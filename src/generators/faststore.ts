import type { Artifact } from "../types";
import { maskEmail } from "../readers/mysql-dump";
import type { IrPage, IrSection, StoreIrV1 } from "../store-ir-v1";
import { decompileToRhe } from "../rhe/decompile";
import { mapStorefrontPath, toCsv } from "./shared";

/**
 * Gerador FastStore/VTEX a partir da Store IR v1.
 *
 * Gera artefatos reais de partida: seções/páginas React TSX, tokens de tema,
 * conteúdo para Headless CMS, redirects 301, plano de importação VTEX em
 * dry-run (ordem de chamadas + payloads derivados dos campos reais) e
 * relatório de paridade inicial.
 *
 * NÃO chama a API da VTEX (sem conta/chave nesta fatia): tudo é plano/dry-run
 * rotulado, nunca "importado".
 */

function pascal(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

function tsxString(value: string): string {
  return JSON.stringify(value);
}

function sectionComponentName(section: IrSection): string {
  const base = pascal(section.name) || "Secao";
  return /section|secao/i.test(base) ? base : `${base}Section`;
}

function renderSectionTsx(section: IrSection): string {
  const name = sectionComponentName(section);
  const heading = section.headings[0] ?? section.name;
  const texts = section.texts.slice(0, 4);
  const isShelf = /destaque|shelf|vitrine|grade|produto/.test(section.name.toLowerCase());
  const isNewsletter = section.interactions.some((i) => i.kind === "newsletter");
  const isFaq = /faq|pergunta/.test(section.name.toLowerCase());
  const lines: string[] = [
    `// Gerado pela Sto**rhe** a partir da seção "${section.name}" da origem.`,
    `// Classificação: ${section.classification} — ${section.rationale}`,
    `// Evidência: ${section.evidence.map((e) => `${e.file}:${e.line}`).join(", ")}`,
    `// Revisar layout, acessibilidade e dados reais antes de publicar.`,
    `import { tokens } from "../../theme/tokens";`,
    "",
    `export interface ${name}Props {`,
    `  title?: string;`,
    isShelf ? `  products?: Array<{ id: string; name: string; price: number; href: string }>;` : `  texts?: string[];`,
    `}`,
    "",
    `export function ${name}(props: ${name}Props) {`,
    `  const title = props.title ?? ${tsxString(heading)};`,
  ];
  if (isShelf) {
    lines.push(
      `  const products = props.products ?? [];`,
      `  return (`,
      `    <section style={{ padding: tokens.spacing.section, background: tokens.colors.background }}>`,
      `      <h2 style={{ color: tokens.colors.primary }}>{title}</h2>`,
      `      <div style={{ display: "grid", gap: 16 }}>`,
      `        {products.map((product) => (`,
      `          <article key={product.id} style={{ borderRadius: tokens.radii.card }}>`,
      `            <a href={product.href}>`,
      `              <h3>{product.name}</h3>`,
      `              <p>{product.price.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</p>`,
      `            </a>`,
      `          </article>`,
      `        ))}`,
      `      </div>`,
      `    </section>`,
      `  );`,
    );
  } else if (isNewsletter) {
    lines.push(
      `  return (`,
      `    <section style={{ padding: tokens.spacing.section, background: tokens.colors.background }}>`,
      `      <h2 style={{ color: tokens.colors.primary }}>{title}</h2>`,
      ...texts.map((t) => `      <p>{${tsxString(t)}}</p>`),
      `      {/* Ligar ao provedor de e-mail/CRM real; não coletar sem consentimento (LGPD). */}`,
      `      <form method="post" action="/api/newsletter">`,
      `        <label>`,
      `          E-mail`,
      `          <input type="email" name="email" required placeholder="Seu e-mail" />`,
      `        </label>`,
      `        <button type="submit" style={{ background: tokens.colors.secondary, borderRadius: tokens.radii.card }}>`,
      `          Assinar`,
      `        </button>`,
      `      </form>`,
      `    </section>`,
      `  );`,
    );
  } else if (isFaq) {
    const questions = section.headings.slice(1);
    lines.push(
      `  return (`,
      `    <section style={{ padding: tokens.spacing.section }}>`,
      `      <h2 style={{ color: tokens.colors.primary }}>{title}</h2>`,
      ...questions.map(
        (q) => `      <details><summary>{${tsxString(q)}}</summary></details>`,
      ),
      ...texts.map((t) => `      <p>{${tsxString(t)}}</p>`),
      `    </section>`,
      `  );`,
    );
  } else {
    lines.push(
      `  const texts = props.texts ?? ${JSON.stringify(texts)};`,
      `  return (`,
      `    <section style={{ padding: tokens.spacing.section, background: tokens.colors.background }}>`,
      `      <h2 style={{ color: tokens.colors.primary }}>{title}</h2>`,
      `      {texts.map((text) => (`,
      `        <p key={text}>{text}</p>`,
      `      ))}`,
      `    </section>`,
      `  );`,
    );
  }
  lines.push(`}`, "");
  return lines.join("\n");
}

function renderPageTsx(ir: StoreIrV1, page: IrPage): string {
  const pageName =
    page.type === "home"
      ? "HomePage"
      : page.type === "plp"
        ? "ProductListingPage"
        : page.type === "pdp"
          ? "ProductDetailPage"
          : page.type === "content"
            ? "InstitutionalPage"
            : `${pascal(page.view)}Page`;
  const byId = new Map(ir.presentation.sections.map((s) => [s.id, s]));
  const sections = page.sectionIds
    .map((id) => byId.get(id))
    .filter((s): s is IrSection => s !== undefined && s.classification === "generated-section");
  const unique = new Map<string, IrSection>();
  for (const s of sections) unique.set(sectionComponentName(s), s);
  const imports = [...unique.keys()]
    .map((name) => `import { ${name} } from "../components/sections/${name}";`)
    .join("\n");
  const body = [...unique.keys()].map((name) => `      <${name} />`).join("\n");
  const nativeNotes = ir.presentation.sections
    .filter((s) => s.pageId === page.id && s.classification !== "generated-section")
    .map((s) => `// ${s.name}: ${s.classification} — ${s.rationale}`)
    .join("\n");
  return [
    `// Gerado pela Sto**rhe** a partir da view "${page.view}" (${page.url ?? "sem URL detectada"}).`,
    `// Tipo: ${page.type}. Título SEO: ${page.title ?? "(não detectado)"}`,
    nativeNotes,
    imports,
    "",
    `export default function ${pageName}() {`,
    `  return (`,
    `    <main>`,
    body || `      <h1>{${tsxString(page.h1 ?? page.view)}}</h1>`,
    `    </main>`,
    `  );`,
    `}`,
    "",
  ]
    .filter((l) => l !== "")
    .join("\n");
}

function renderTokens(ir: StoreIrV1): { ts: string; css: string } {
  const t = ir.presentation.tokens;
  const pick = (record: Record<string, string>, keys: string[], fallback: string): string => {
    for (const key of keys) {
      const found = Object.entries(record).find(([k]) => k.toLowerCase().includes(key));
      if (found) return found[1];
    }
    return fallback;
  };
  const primary = pick(t.colors, ["primaria", "primary"], "#111827");
  const secondary = pick(t.colors, ["secundaria", "secondary"], "#f59e0b");
  const background = pick(t.colors, ["fundo", "background"], "#ffffff");
  const text = pick(t.colors, ["texto", "text"], "#1f2937");
  const font = pick(t.fonts, ["principal", "primary", "sans"], "Arial, sans-serif");
  const radius = pick(t.radii, ["borda", "loja", "card", "radius"], "8px");
  const spacing = pick(t.spacing, ["secao", "section"], "48px");
  const ts = [
    `// Tokens extraídos da origem pela Sto**rhe** (CSS/Tailwind). Conferir com a identidade visual.`,
    `export const tokens = {`,
    `  colors: { primary: ${tsxString(primary)}, secondary: ${tsxString(secondary)}, background: ${tsxString(background)}, text: ${tsxString(text)} },`,
    `  fonts: { principal: ${tsxString(font)} },`,
    `  radii: { card: ${tsxString(radius)} },`,
    `  spacing: { section: ${tsxString(spacing)} },`,
    `  breakpoints: ${JSON.stringify(t.breakpoints)},`,
    `  source: ${JSON.stringify({ colors: t.colors, fonts: t.fonts, radii: t.radii, spacing: t.spacing, cssVariables: t.cssVariables }, null, 2)},`,
    `} as const;`,
    "",
  ].join("\n");
  const cssVars = Object.entries(t.cssVariables)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join("\n");
  const css = [
    `/* Tokens extraídos da origem pela Sto**rhe**. */`,
    `:root {`,
    cssVars || `  --cor-primaria: ${primary};`,
    `}`,
    "",
  ].join("\n");
  return { ts, css };
}

function buildRedirects(ir: StoreIrV1): Array<{ from: string; to: string; type: 301; note: string }> {
  const redirects: Array<{ from: string; to: string; type: 301; note: string }> = [];
  const seen = new Set<string>();
  // Redirect declarado por humano na linguagem .rhe vence a heurística.
  for (const declared of ir.redirects ?? []) {
    if (declared.from === declared.to || seen.has(declared.from)) continue;
    seen.add(declared.from);
    redirects.push({
      from: declared.from,
      to: declared.to,
      type: 301,
      note: declared.note ?? "Redirect declarado na linguagem .rhe.",
    });
  }
  const add = (from: string, to: string, note: string): void => {
    if (from === to || seen.has(from)) return;
    seen.add(from);
    redirects.push({ from, to, type: 301, note });
  };
  for (const route of ir.backend.routes) {
    if (route.method !== "GET" || route.area !== "storefront") continue;
    add(route.uri, mapStorefrontPath(route.uri, "vtex"), "Heurística de padrão VTEX; revisar slug a slug com dados reais.");
  }
  for (const page of ir.presentation.pages) {
    if (!page.url || page.classification === "discard") continue;
    if (page.type === "content") {
      add(page.url, page.url, "Página institucional mantém a URL no FastStore (sem redirect).");
    }
  }
  return redirects.sort((a, b) => a.from.localeCompare(b.from));
}

function fieldMap(ir: StoreIrV1, tableName: string): Record<string, string> {
  const table = ir.backend.tables.find((t) => t.name === tableName);
  const model = ir.backend.models.find((m) => m.table === tableName);
  const fields = table ? table.columns.map((c) => c.name) : (model?.fillable ?? []);
  const map: Record<string, string> = {};
  for (const f of fields) map[f] = f;
  return map;
}

function buildImportPlan(ir: StoreIrV1): Record<string, unknown> {
  const step = (
    order: number,
    resource: string,
    source: string,
    api: string,
    payloadTemplate: Record<string, unknown>,
    notes: string,
  ): Record<string, unknown> => ({
    order,
    resource,
    source,
    api,
    mode: "dry-run",
    idempotency:
      "Consultar mapa de IDs (origem→destino) antes de criar; se já existe destino, atualizar (PUT/PATCH) em vez de duplicar. Reexecutar o plano não duplica.",
    payloadTemplate,
    notes,
  });
  return {
    target: "vtex-faststore",
    mode: "dry-run",
    warning:
      "Plano de importação gerado pela Sto**rhe**. NENHUMA chamada foi feita à VTEX (sem conta/chave nesta fatia). Payloads são modelos derivados dos campos reais detectados; preencher com dados do banco e validar em conta de homologação.",
    generatedFrom: ir.version,
    steps: [
      step(1, "categorias", "categorias", "Catalog API: criar departamento/categoria", {
        name: "{{categorias.nome}}",
        slug: "{{categorias.slug}}",
        isActive: true,
      }, `Campos de origem: ${Object.keys(fieldMap(ir, "categorias")).join(", ") || "não detectados"}.`),
      step(2, "produtos", "produtos", "Catalog API: criar produto", {
        name: "{{produtos.nome}}",
        slug: "{{produtos.slug}}",
        description: "{{produtos.descricao}}",
        categoryId: "{{mapa:categorias.id->vtexCategoryId}}",
        isActive: true,
      }, `Campos de origem: ${Object.keys(fieldMap(ir, "produtos")).join(", ") || "não detectados"}. Imagens: re-hospedar e associar ao SKU.`),
      step(3, "skus", "produtos (variações)", "Catalog API: criar SKU", {
        productId: "{{mapa:produtos.id->vtexProductId}}",
        name: "{{produtos.nome}}",
        refId: "{{produtos.slug}}",
      }, "Se a origem tiver tabela de variações, um SKU por variação; senão, SKU único por produto."),
      step(4, "precos", "produtos.preco / preco_promocional", "Pricing API: preço fixo", {
        skuId: "{{mapa:produtos.id->vtexSkuId}}",
        costPrice: "{{produtos.preco}}",
        listPrice: "{{produtos.preco}}",
        basePrice: "{{produtos.preco_promocional ?? produtos.preco}}",
      }, "Conferir moeda, políticas comerciais e tabelas de preço B2B se existirem."),
      step(5, "estoque", "produtos.estoque", "Logistics API: inventário por doca/armazém", {
        skuId: "{{mapa:produtos.id->vtexSkuId}}",
        warehouseId: "{{config:warehouseId}}",
        quantity: "{{produtos.estoque}}",
      }, "Estoque muda rápido: importar perto da virada e reconciliar com delta sync."),
      step(6, "clientes", "clientes", "Master Data (CL): criar cliente", {
        email: "{{clientes.email}}",
        firstName: "{{clientes.nome}}",
        document: "{{clientes.documento}}",
        phone: "{{clientes.telefone}}",
      }, "Senhas NÃO migram: cliente redefine no primeiro acesso. LGPD: base legal e minimização."),
      step(7, "pedidos-historico", "pedidos", "OMS: histórico de pedidos (consulta)", {
        orderId: "{{pedidos.id}}",
        clientEmail: "{{mapa:clientes.id->email}}",
        status: "{{pedidos.status}}",
        value: "{{pedidos.total}}",
        discounts: "{{pedidos.desconto}}",
        shippingValue: "{{pedidos.frete}}",
      }, "Histórico para atendimento/consulta; pedidos novos nascem na VTEX. Replay de paridade usa estes pedidos."),
      step(8, "cupons-promocoes", "cupons + regras da IR", "Promotions: cupom/promoção", {
        couponCode: "{{cupons.codigo}}",
        discountPercent: "{{cupons.desconto_percentual}}",
        expiration: "{{cupons.validade}}",
      }, `Regras detectadas para recriar: ${ir.rules.map((r) => r.title).join("; ") || "nenhuma"}.`),
    ],
    dataCounts: ir.data ? ir.data.counts : null,
    executable:
      "Este plano é executável pelo comando import (dry-run por padrão; --execute com credenciais VTEX só de ambiente, ou --mock para teste). Payloads são modelos ainda não validados contra conta VTEX real.",
    idMap: ir.idMap,
    reconciliation: [
      "Contagens origem × destino por recurso (categorias, produtos, SKUs, clientes, pedidos).",
      "Somas: valor total de pedidos, estoque total, preços (amostra + extremos).",
      "Amostra de produtos com imagem, preço promocional e categoria conferidos na vitrine de homologação.",
      "Replay de pedidos históricos comparando desconto/frete/total centavo a centavo.",
    ],
  };
}

function buildCmsContent(ir: StoreIrV1): Record<string, unknown> {
  return {
    target: "vtex-headless-cms",
    mode: "dry-run",
    warning: "Conteúdo extraído das views de origem para importar no Headless CMS. Nada foi publicado.",
    entries: ir.presentation.pages
      .filter((p) => p.classification !== "discard")
      .map((page) => ({
        pageId: page.id,
        type: page.type,
        url: page.url ?? null,
        title: page.title ?? page.h1 ?? page.view,
        metaDescription: page.metaDescription ?? null,
        sections: ir.presentation.sections
          .filter((s) => s.pageId === page.id)
          .map((s) => ({
            name: s.name,
            classification: s.classification,
            headings: s.headings,
            texts: s.texts,
          })),
      })),
  };
}

export function renderParityReport(ir: StoreIrV1): string {
  const lines: string[] = [];
  const pages = ir.presentation.pages;
  const sections = ir.presentation.sections;
  const byClass = (cls: string): number => sections.filter((s) => s.classification === cls).length;
  lines.push(`# Relatório de paridade inicial: ${ir.source.projectName} → VTEX/FastStore`);
  lines.push("");
  lines.push(
    `Gerado pela Sto**rhe** a partir da Store IR \`${ir.version}\`. ` +
      "Isto é o plano de conferência **antes** da virada: nenhuma chamada foi feita à VTEX " +
      "(sem conta/chave nesta fatia) e nada foi importado ainda.",
  );
  lines.push("");
  lines.push("## O que foi lido da origem");
  lines.push("");
  lines.push(`- Leitores: ${ir.source.readersUsed.join(", ")}`);
  lines.push(`- Rotas: ${ir.backend.routes.length} | Models: ${ir.backend.models.length} | Tabelas: ${ir.backend.tables.length}`);
  lines.push(`- Páginas de vitrine: ${pages.filter((p) => p.classification !== "discard").length} (descartadas: ${pages.filter((p) => p.classification === "discard").length})`);
  lines.push(
    `- Seções: ${sections.length} (geradas ${byClass("generated-section")}, nativas ${byClass("native")}, ` +
      `customizadas ${byClass("custom-component")}, conteúdo ${byClass("content")}, descartadas ${byClass("discard")})`,
  );
  lines.push(`- Regras como intenção: ${ir.rules.length}`);
  for (const rule of ir.rules) {
    lines.push(
      `  - ${rule.title} (confiança ${rule.confidence.toFixed(2)}) → ${rule.vtexHome}`,
    );
  }
  lines.push(`- Integrações: ${ir.backend.integrations.map((i) => i.name).join(", ") || "nenhuma"}`);
  if (ir.data) {
    const c = ir.data.counts;
    lines.push(
      `- Dados reais do dump \`${ir.data.source.file}\`: ${c["categories"] ?? 0} categorias, ` +
        `${c["products"] ?? 0} produtos, ${c["skus"] ?? 0} SKUs, ${c["customers"] ?? 0} clientes, ` +
        `${c["orders"] ?? 0} pedidos (${c["orderItems"] ?? 0} itens), ${c["coupons"] ?? 0} cupons ` +
        `(${ir.data.source.rowsRead} linhas lidas, ${ir.data.source.tablesFound} tabelas).`,
    );
    if (ir.data.source.droppedSensitiveColumns.length > 0) {
      lines.push(
        `- Colunas sensíveis descartadas na leitura (valores nunca entraram na IR): ${ir.data.source.droppedSensitiveColumns.join(", ")}.`,
      );
    }
    for (const customer of ir.data.customers.slice(0, 10)) {
      lines.push(`  - cliente ${customer.name} <${maskEmail(customer.email)}>`);
    }
    for (const warning of ir.data.warnings) {
      lines.push(`  - aviso do dump: ${warning}`);
    }
  } else {
    lines.push("- Dados reais: dump não informado nesta análise (use --dump caminho.sql).");
  }
  lines.push("");
  lines.push("## O que conferir antes da virada (paridade provada)");
  lines.push("");
  lines.push("1. **Dados**: contagens e somas origem × destino (catálogo, clientes, pedidos, estoque).");
  lines.push("2. **Preço/desconto/frete**: replay de pedidos históricos na homologação, centavo a centavo.");
  lines.push("3. **URLs/SEO**: cada redirect 301 testado; title/meta das páginas preservados.");
  lines.push("4. **Vitrine**: screenshot origem × destino (desktop/mobile), busca, filtros, PDP, compra de teste.");
  lines.push("5. **Regras**: cada regra acima recriada e testada nos limiares (logo abaixo/acima do valor).");
  lines.push("6. **Integrações**: gateway, frete, ERP e analytics reconectados com credenciais do cliente (cofre).");
  lines.push("7. **Virada**: delta sync final (pedidos/clientes/estoque), janela de congelamento e rollback documentado.");
  lines.push("");
  lines.push("## Divergências conhecidas e perguntas pendentes");
  lines.push("");
  if (ir.questions.length === 0) {
    lines.push("- Nenhuma pergunta pendente gerada pelos leitores.");
  } else {
    for (const q of ir.questions) {
      lines.push(`- **${q.topic}** (confiança ${q.confidence.toFixed(2)}): ${q.question}`);
    }
  }
  const custom = sections.filter((s) => s.classification === "custom-component");
  for (const s of custom) {
    lines.push(`- Componente customizado a construir: ${s.name} (${s.pageId}) — ${s.rationale}`);
  }
  lines.push("");
  lines.push("## Limites honestos desta fatia");
  lines.push("");
  lines.push("- Leitura Laravel/Blade é heurística textual em TypeScript, **não** AST de PHP: o worker PHP (nikic/php-parser) pluga depois pelo mesmo contrato de leitor.");
  lines.push("- Nenhuma API real da VTEX foi chamada nesta análise: o importador executa com --execute e credenciais de ambiente, mas os payloads são modelos ainda não validados contra conta VTEX real.");
  lines.push(
    ir.data
      ? "- Dados vieram do dump informado; o JSON da IR com dados contém e-mail/documento de clientes e deve ser tratado como arquivo sensível (senha/hash foram descartados na leitura)."
      : "- Dados reais do banco não foram lidos nesta análise: campos vêm de models/migrations; valores entram com --dump.",
  );
  lines.push("- O preview FastStore gerado compila e renderiza isolado; isso não prova integração com o starter FastStore oficial nem compra em homologação.");
  lines.push("- Componentes TSX gerados são ponto de partida revisável, não vitrine final aprovada.");
  lines.push("");
  return lines.join("\n");
}

function pageComponentName(page: IrPage): string {
  return page.type === "home"
    ? "HomePage"
    : page.type === "plp"
      ? "ProductListingPage"
      : page.type === "pdp"
        ? "ProductDetailPage"
        : page.type === "content"
          ? "InstitutionalPage"
          : `${pascal(page.view)}Page`;
}

/**
 * Preview mínimo verificável: compila com tsc e renderiza HTML no servidor
 * com produtos reais do dump (quando houver). Prova que o TSX gerado compila
 * e renderiza isolado — NÃO prova integração com o starter FastStore oficial
 * nem com conta VTEX, que exige homologação real.
 */
function renderPreviewTsx(ir: StoreIrV1): string {
  const pages = ir.presentation.pages.filter((p) => p.classification !== "discard");
  const pageNames = [...new Set(pages.map(pageComponentName))];
  const shelf = ir.presentation.sections.find(
    (s) =>
      s.classification === "generated-section" &&
      /destaque|shelf|vitrine|grade|produto/.test(s.name.toLowerCase()),
  );
  const shelfName = shelf ? sectionComponentName(shelf) : undefined;
  const products = (ir.data?.products ?? []).slice(0, 8).map((p) => ({
    id: p.id,
    name: p.name,
    price: p.pricePromo ?? p.price,
    href: p.slug ? `/${p.slug}/p` : `/produto-${p.id}/p`,
  }));
  const lines: string[] = [
    `// Preview de verificação gerado pela Sto**rhe**: compila (tsc) e renderiza`,
    `// HTML com dados reais do dump. Não é a vitrine final nem prova integração`,
    `// com o starter FastStore oficial — isso se valida em homologação VTEX.`,
    `import { createElement } from "react";`,
    `import { renderToStaticMarkup } from "react-dom/server";`,
    ...pageNames.map((name) => `import ${name} from "./pages/${name}";`),
  ];
  if (shelfName) {
    lines.push(`import { ${shelfName} } from "./components/sections/${shelfName}";`);
  }
  lines.push(
    "",
    `export const previewProducts = ${JSON.stringify(products, null, 2)};`,
    "",
    `export function renderPreviewHtml(): string {`,
    `  return renderToStaticMarkup(`,
    `    createElement(`,
    `      "div",`,
    `      null,`,
    ...pageNames.map((name) => `      createElement(${name}),`),
    ...(shelfName
      ? [`      createElement(${shelfName}, { products: previewProducts }),`]
      : []),
    `    ),`,
    `  );`,
    `}`,
    "",
  );
  return lines.join("\n");
}

const PREVIEW_TSCONFIG = {
  compilerOptions: {
    target: "ES2022",
    lib: ["ES2022", "DOM"],
    jsx: "react-jsx",
    module: "ESNext",
    moduleResolution: "Bundler",
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    forceConsistentCasingInFileNames: true,
    types: [] as string[],
  },
  include: ["src"],
};

export function generateFastStore(ir: StoreIrV1): Artifact[] {
  const artifacts: Artifact[] = [];

  // Seções geradas (únicas por nome de componente).
  const generated = new Map<string, IrSection>();
  for (const section of ir.presentation.sections) {
    if (section.classification !== "generated-section") continue;
    const name = sectionComponentName(section);
    if (!generated.has(name)) generated.set(name, section);
  }
  for (const [name, section] of [...generated.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    artifacts.push({
      filename: `faststore/src/components/sections/${name}.tsx`,
      contentType: "text/plain",
      description: `Seção React gerada a partir de "${section.name}" (${section.pageId}).`,
      content: renderSectionTsx(section),
    });
  }

  // Páginas de vitrine (home/PLP/PDP/institucional/…), sem checkout/admin.
  for (const page of ir.presentation.pages) {
    if (page.classification === "discard") continue;
    const fileName =
      page.type === "home"
        ? "HomePage"
        : page.type === "plp"
          ? "ProductListingPage"
          : page.type === "pdp"
            ? "ProductDetailPage"
            : page.type === "content"
              ? "InstitutionalPage"
              : `${pascal(page.view)}Page`;
    artifacts.push({
      filename: `faststore/src/pages/${fileName}.tsx`,
      contentType: "text/plain",
      description: `Página FastStore gerada da view ${page.view} (${page.type}, ${page.url ?? "sem URL"}).`,
      content: renderPageTsx(ir, page),
    });
  }

  artifacts.push({
    filename: "faststore/src/preview.tsx",
    contentType: "text/plain",
    description:
      "Preview de verificação: renderiza as páginas geradas com produtos do dump (compila e renderiza isolado; não é o starter oficial).",
    content: renderPreviewTsx(ir),
  });
  artifacts.push({
    filename: "faststore/tsconfig.json",
    contentType: "application/json",
    description: "tsconfig do preview: prova com tsc --noEmit que o TSX gerado compila.",
    content: JSON.stringify(PREVIEW_TSCONFIG, null, 2) + "\n",
  });

  const tokens = renderTokens(ir);
  artifacts.push({
    filename: "faststore/src/theme/tokens.ts",
    contentType: "text/plain",
    description: "Tokens de tema extraídos do CSS/Tailwind da origem.",
    content: tokens.ts,
  });
  artifacts.push({
    filename: "faststore/src/theme/tokens.css",
    contentType: "text/css",
    description: "Variáveis CSS extraídas da origem.",
    content: tokens.css,
  });

  artifacts.push({
    filename: "faststore/cms/content.json",
    contentType: "application/json",
    description: "Conteúdo para o Headless CMS da VTEX (dry-run, nada publicado).",
    content: JSON.stringify(buildCmsContent(ir), null, 2) + "\n",
  });

  const redirects = buildRedirects(ir);
  artifacts.push({
    filename: "faststore/redirects.json",
    contentType: "application/json",
    description: "Redirects 301 URL antiga → FastStore/VTEX (revisar slug a slug).",
    content: JSON.stringify({ redirects }, null, 2) + "\n",
  });
  artifacts.push({
    filename: "faststore/redirects.csv",
    contentType: "text/csv",
    description: "Redirects 301 em CSV para revisão/importação assistida.",
    content: toCsv(
      ["from", "to", "type"],
      redirects.map((r) => [r.from, r.to, String(r.type)]),
    ),
  });

  artifacts.push({
    filename: "vtex/import-plan.json",
    contentType: "application/json",
    description: "Plano de importação VTEX em dry-run: ordem de chamadas, payloads-modelo e idempotência. Nenhuma chamada real feita.",
    content: JSON.stringify(buildImportPlan(ir), null, 2) + "\n",
  });
  artifacts.push({
    filename: "vtex/id-map.json",
    contentType: "application/json",
    description: "Mapa de IDs origem→destino (targetId preenchido na importação real).",
    content: JSON.stringify(ir.idMap, null, 2) + "\n",
  });
  artifacts.push({
    filename: "relatorio-paridade.md",
    contentType: "text/markdown",
    description: "Relatório de paridade inicial: o que conferir, divergências e perguntas.",
    content: renderParityReport(ir),
  });
  artifacts.push({
    filename: "loja.rhe",
    contentType: "text/plain",
    description:
      "A loja na linguagem .rhe: especificação legível e editável da Store IR (sem dados de clientes/pedidos). Edite e recompile com: storhe compile loja.rhe",
    content: decompileToRhe(ir, { includeData: false }),
  });
  artifacts.push({
    filename: "store-ir-v1.json",
    contentType: "application/json",
    description: "Store IR v1 completa gerada pelos leitores.",
    content: JSON.stringify(ir, null, 2) + "\n",
  });

  return artifacts;
}
