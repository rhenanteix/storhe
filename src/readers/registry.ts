import type { ScanResult } from "../scanner";
import { detectStack } from "../analyzer";
import {
  STORE_IR_V1_VERSION,
  type DesignTokens,
  type HumanQuestion,
  type IdMapEntry,
  type IrPage,
  type StoreIrV1,
} from "../store-ir-v1";
import { bladeReader } from "./blade";
import { laravelReader } from "./laravel";
import { ReaderRegistry, type ReaderContext } from "./sdk";

/**
 * Registro padrão de leitores + montagem da Store IR v1 a partir dos
 * fragmentos. Origem nova entra registrando um leitor aqui (ou injetando
 * outro registro) — núcleo e geradores não mudam. É aqui que o worker PHP
 * com AST vai plugar depois, pelo mesmo contrato do sdk.ts.
 */
export function defaultRegistry(): ReaderRegistry {
  return new ReaderRegistry().register(laravelReader).register(bladeReader);
}

const EMPTY_TOKENS: DesignTokens = {
  colors: {},
  fonts: {},
  radii: {},
  spacing: {},
  breakpoints: [],
  cssVariables: {},
  evidence: [],
};

function buildIdMap(ir: Omit<StoreIrV1, "idMap">): IdMapEntry[] {
  const entries: IdMapEntry[] = [];
  const push = (sourceKind: string, sourceId: string, targetKind: string, strategy: string): void => {
    entries.push({ sourceKind, sourceId, targetKind, targetId: null, strategy });
  };
  for (const model of ir.backend.models) {
    const target =
      model.name === "Produto"
        ? "vtex:product+sku"
        : model.name === "Categoria"
          ? "vtex:category"
          : model.name === "Cliente"
            ? "vtex:master-data-cl"
            : model.name === "Pedido"
              ? "vtex:order-history"
              : model.name === "Cupom"
                ? "vtex:promotion-coupon"
                : "manual";
    push(
      "model",
      model.table,
      target,
      "Chave natural de origem (tabela + id/slug/email) gravada no mapa antes de criar; reimportação consulta o mapa e atualiza em vez de duplicar.",
    );
  }
  for (const page of ir.presentation.pages) {
    if (page.classification === "discard") continue;
    push(
      "page",
      page.view,
      page.type === "content" ? "faststore:cms-page" : "faststore:route",
      "URL de origem como chave; redirect 301 gerado a partir do mesmo mapa.",
    );
  }
  for (const rule of ir.rules) {
    push(
      "rule",
      rule.id,
      "vtex:promotion-or-app",
      "Id da regra na IR como referência externa da promoção/app; recriar só se o mapa não tiver destino.",
    );
  }
  return entries.sort((a, b) =>
    `${a.sourceKind}:${a.sourceId}`.localeCompare(`${b.sourceKind}:${b.sourceId}`),
  );
}

/**
 * Monta a Store IR v1: roda os leitores aplicáveis, funde os fragmentos,
 * liga página↔rota (via controller que retorna a view), monta SEO, mapa de
 * IDs e perguntas. Determinístico: mesma entrada, mesma IR (exceto data).
 */
export function buildStoreIrV1(
  scan: ScanResult,
  projectName: string,
  registry: ReaderRegistry = defaultRegistry(),
): StoreIrV1 {
  const context: ReaderContext = { files: scan.files, projectName };
  const results = registry.runAll(context);
  const stack = detectStack(scan.files);

  const routes = results.flatMap((r) => r.fragment.routes ?? []);
  const models = results.flatMap((r) => r.fragment.models ?? []);
  const tables = results.flatMap((r) => r.fragment.tables ?? []);
  const codeUnits = results.flatMap((r) => r.fragment.codeUnits ?? []);
  const integrations = results.flatMap((r) => r.fragment.integrations ?? []);
  const rules = results.flatMap((r) => r.fragment.rules ?? []);
  const pages = results.flatMap((r) => r.fragment.pages ?? []);
  const sections = results.flatMap((r) => r.fragment.sections ?? []);
  const tokens =
    results.map((r) => r.fragment.tokens).find((t) => t !== undefined) ?? EMPTY_TOKENS;
  const questions: HumanQuestion[] = results.flatMap((r) => r.fragment.questions ?? []);

  // Liga página à rota: rota → controller@action → método que retorna view.
  const viewToRoute = new Map<string, (typeof routes)[number]>();
  for (const route of routes) {
    if (!route.controller || !route.action || route.method !== "GET") continue;
    const unit = codeUnits.find((u) => u.name === route.controller);
    const method = unit?.methods.find((m) => m.name === route.action);
    if (method?.returnsView && !viewToRoute.has(method.returnsView)) {
      viewToRoute.set(method.returnsView, route);
    }
  }
  const pagesWithUrl: IrPage[] = pages.map((page) => {
    const route = viewToRoute.get(page.view);
    if (!route) return page;
    const linked: IrPage = { ...page, url: route.uri, confidence: Math.max(page.confidence, 0.9) };
    if (route.name) linked.routeName = route.name;
    return linked;
  });

  const interactions = sections.flatMap((s) => s.interactions);
  const seo = pagesWithUrl
    .filter((p) => p.url && p.classification !== "discard")
    .map((p) => {
      const entry: StoreIrV1["presentation"]["seo"][number] = { url: p.url ?? "/", pageId: p.id };
      if (p.title) entry.title = p.title;
      if (p.metaDescription) entry.metaDescription = p.metaDescription;
      return entry;
    })
    .sort((a, b) => a.url.localeCompare(b.url));

  const partial: Omit<StoreIrV1, "idMap"> = {
    version: STORE_IR_V1_VERSION,
    generatedAt: new Date().toISOString(),
    source: {
      projectName,
      languages: stack.languages,
      frameworks: stack.frameworks,
      filesScanned: scan.files.length,
      filesSkipped: scan.skipped,
      warnings: scan.warnings,
      readersUsed: results.map((r) => r.reader.id),
    },
    backend: { routes, models, tables, codeUnits, integrations },
    rules,
    presentation: { pages: pagesWithUrl, sections, tokens, interactions, seo },
    questions: questions.sort((a, b) => a.id.localeCompare(b.id)),
  };

  return {
    ...partial,
    idMap: {
      entries: buildIdMap(partial),
      note: "Mapa origem→destino: targetId nasce null e é preenchido pela importação real; a estratégia por item garante idempotência (rodar de novo atualiza, não duplica).",
    },
  };
}
