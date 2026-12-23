import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runFastStoreSlice } from "../src/faststore-slice";
import { ReaderRegistry, type StoreReader } from "../src/readers/sdk";
import { defaultRegistry } from "../src/readers/registry";
import { scanProject } from "../src/scanner";
import { validateStoreIrV1 } from "../src/store-ir-v1";
import { createAppServer } from "../src/server";

const FIXTURE = join(__dirname, "..", "..", "fixtures", "mini-loja-laravel");

test("SDK de leitores: registro plugável, capacidades por dimensão e duplicado recusado", () => {
  const registry = defaultRegistry();
  const readers = registry.list();
  assert.deepEqual(
    readers.map((r) => r.id).sort(),
    ["angular-ts", "blade-css-ts", "laravel-ts", "react-next-ts", "vue-nuxt-ts"],
  );
  const dimensions = new Set(readers.flatMap((r) => r.capabilities.map((c) => c.dimension)));
  assert.ok(dimensions.has("backend"));
  assert.ok(dimensions.has("frontend"));
  assert.ok(dimensions.has("dados"));
  // Profundidade honesta: heurística textual, não AST PHP.
  for (const reader of readers) {
    for (const cap of reader.capabilities) {
      assert.equal(cap.depth, "heuristica-textual");
    }
  }
  assert.throws(() => registry.register(readers[0] as StoreReader), /já registrado/);

  // Um leitor novo pluga sem tocar no núcleo (ex.: futuro worker PHP).
  const fakePhpWorker: StoreReader = {
    id: "laravel-php-ast",
    name: "Worker PHP (futuro)",
    capabilities: [
      { dimension: "backend", technology: "php-ast", extracts: ["regras"], depth: "ast-nativa" },
    ],
    supports: () => false,
    read: () => ({}),
  };
  const custom = new ReaderRegistry().register(fakePhpWorker);
  assert.equal(custom.list().length, 1);
  assert.equal(custom.applicable({ files: [], projectName: "x" }).length, 0);
});

test("leitor Laravel: rotas com nome/controller, models, tabelas e evidência arquivo:linha", () => {
  const { storeIr } = runFastStoreSlice(FIXTURE);
  const home = storeIr.backend.routes.find((r) => r.uri === "/");
  assert.equal(home?.method, "GET");
  assert.equal(home?.name, "home");
  assert.equal(home?.controller, "HomeController");
  assert.equal(home?.action, "index");
  assert.ok((home?.evidence[0]?.line ?? 0) >= 1);
  assert.ok(storeIr.backend.routes.some((r) => r.method === "RESOURCE" && r.uri === "/admin/produtos"));
  assert.ok(storeIr.backend.routes.some((r) => r.uri === "/checkout" && r.area === "checkout"));

  const produto = storeIr.backend.models.find((m) => m.name === "Produto");
  assert.equal(produto?.table, "produtos");
  assert.equal(produto?.tableInferred, false);
  assert.ok(produto?.fillable.includes("preco_promocional"));
  assert.equal(produto?.casts["preco"], "decimal:2");
  assert.ok(
    produto?.relationships.some((r) => r.type === "belongsTo" && r.target === "Categoria"),
  );
  const categoria = storeIr.backend.models.find((m) => m.name === "Categoria");
  assert.equal(categoria?.table, "categorias");
  assert.equal(categoria?.tableInferred, true);

  const produtos = storeIr.backend.tables.find((t) => t.name === "produtos");
  const preco = produtos?.columns.find((c) => c.name === "preco");
  assert.equal(preco?.type, "decimal");
  assert.ok((preco?.evidence[0]?.line ?? 0) >= 1);
  const slug = produtos?.columns.find((c) => c.name === "slug");
  assert.equal(slug?.unique, true);
  const estoque = produtos?.columns.find((c) => c.name === "estoque");
  assert.equal(estoque?.default, "0");
  for (const table of ["categorias", "clientes", "cupons", "pedidos"]) {
    assert.ok(storeIr.backend.tables.some((t) => t.name === table), `tabela ${table}`);
  }

  const desconto = storeIr.backend.codeUnits.find((u) => u.name === "DescontoService");
  assert.ok(desconto?.methods.some((m) => m.name === "aplicar" && m.signals.includes("discount")));
  const homeController = storeIr.backend.codeUnits.find((u) => u.name === "HomeController");
  assert.equal(homeController?.methods[0]?.returnsView, "home");

  // Integrações só por nome de config/dependência, sem valores.
  const mp = storeIr.backend.integrations.find((i) => i.name === "Mercado Pago");
  assert.ok(mp);
  assert.ok(mp.configKeys.includes("mercadopago"));
  assert.ok(storeIr.backend.integrations.some((i) => i.name === "Correios"));
});

test("regras como intenção: limiares, percentuais, frete grátis, fidelidade e pergunta honesta", () => {
  const { storeIr } = runFastStoreSlice(FIXTURE);
  const byId = new Map(storeIr.rules.map((r) => [r.id, r]));

  const discount = byId.get("rule:discount-threshold-199");
  assert.equal(discount?.condition?.type, "subtotal_gte");
  assert.equal(discount?.condition?.value, 199);
  assert.equal(discount?.effect?.type, "discount_percent");
  assert.equal(discount?.effect?.value, 10);
  assert.ok((discount?.confidence ?? 0) >= 0.85);
  assert.ok(discount?.evidence[0]?.file.endsWith("DescontoService.php"));

  const freeShipping = byId.get("rule:free-shipping-299");
  assert.equal(freeShipping?.condition?.value, 299);
  assert.equal(freeShipping?.effect?.type, "free_shipping");

  assert.equal(byId.get("rule:loyalty-points")?.effect?.value, 10);
  assert.equal(byId.get("rule:loyalty-cashback")?.effect?.value, 5);
  assert.ok(byId.get("rule:coupon"));
  assert.ok(byId.get("rule:shipping-table"));
  assert.ok(byId.get("rule:payment-methods")?.title.includes("pix"));

  // Service sem sinal reconhecido vira pergunta, não some.
  assert.ok(
    storeIr.questions.some((q) => q.topic === "code:relatoriocustomservice"),
    "pergunta sobre RelatorioCustomService",
  );
});

test("leitor Blade: páginas, seções classificadas, conteúdo, interações, tokens e SEO", () => {
  const { storeIr } = runFastStoreSlice(FIXTURE);
  const pages = new Map(storeIr.presentation.pages.map((p) => [p.view, p]));
  assert.equal(pages.get("home")?.type, "home");
  assert.equal(pages.get("home")?.url, "/");
  assert.equal(pages.get("produtos.index")?.type, "plp");
  assert.equal(pages.get("produtos.index")?.url, "/produtos");
  assert.equal(pages.get("produtos.show")?.type, "pdp");
  assert.equal(pages.get("produtos.show")?.url, "/produtos/{slug}");
  assert.equal(pages.get("paginas.sobre")?.type, "content");
  assert.equal(pages.get("paginas.sobre")?.url, "/sobre");
  assert.equal(pages.get("paginas.sobre")?.classification, "content");
  assert.equal(pages.get("checkout.index")?.classification, "discard");
  assert.equal(pages.get("admin.dashboard")?.classification, "discard");
  assert.ok(pages.get("home")?.title?.includes("Mini Loja"));
  assert.ok(pages.get("home")?.metaDescription?.includes("frete grátis"));

  const sections = storeIr.presentation.sections;
  const byName = (name: string) => sections.filter((s) => s.name === name);
  assert.equal(byName("hero")[0]?.classification, "generated-section");
  assert.ok(byName("hero")[0]?.headings.some((h) => h.includes("Ofertas da semana")));
  assert.equal(byName("filtros")[0]?.classification, "native");
  assert.equal(byName("calcular-frete")[0]?.classification, "custom-component");
  assert.equal(byName("institucional")[0]?.classification, "content");
  assert.ok(byName("destaques")[0]?.includes.includes("partials.produto-card"));
  for (const section of sections) {
    assert.ok(section.rationale.length > 10, `motivo da seção ${section.id}`);
    assert.ok((section.evidence[0]?.line ?? 0) >= 1);
  }

  const kinds = new Set(storeIr.presentation.interactions.map((i) => i.kind));
  for (const kind of ["search", "newsletter", "filter", "add-to-cart", "shipping-calculator"]) {
    assert.ok(kinds.has(kind as never), `interação ${kind}`);
  }

  const tokens = storeIr.presentation.tokens;
  assert.equal(tokens.colors["cor-primaria"], "#14532d");
  assert.ok(tokens.fonts["fonte-principal"]?.includes("Inter"));
  assert.equal(tokens.radii["raio-borda"], "12px");
  assert.deepEqual(tokens.breakpoints, [768, 1200]);

  assert.ok(storeIr.presentation.seo.some((s) => s.url === "/" && s.title?.includes("Mini Loja")));
});

test("Store IR v1 valida e reprova contrato quebrado com erro claro", () => {
  const { storeIr, validation } = runFastStoreSlice(FIXTURE);
  assert.equal(storeIr.version, "store-ir/v1");
  assert.equal(validation.valid, true, validation.errors.join("; "));

  const broken = structuredClone(storeIr);
  const firstSection = broken.presentation.sections[0];
  assert.ok(firstSection);
  firstSection.pageId = "page:inexistente";
  const result = validateStoreIrV1(broken);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes("página inexistente")));

  const lowConfidence = structuredClone(storeIr);
  const rule = lowConfidence.rules[0];
  assert.ok(rule);
  rule.confidence = 0.3;
  lowConfidence.questions = lowConfidence.questions.filter((q) => q.topic !== rule.id);
  const result2 = validateStoreIrV1(lowConfidence);
  assert.equal(result2.valid, false);
  assert.ok(result2.errors.some((e) => e.includes("sem pergunta para humano")));
});

test("gerador FastStore: páginas/seções TSX, tokens, CMS, redirects e paridade", () => {
  const { artifacts, reportMarkdown } = runFastStoreSlice(FIXTURE);
  const names = artifacts.map((a) => a.filename);
  for (const expected of [
    "faststore/src/pages/HomePage.tsx",
    "faststore/src/pages/ProductListingPage.tsx",
    "faststore/src/pages/ProductDetailPage.tsx",
    "faststore/src/pages/InstitutionalPage.tsx",
    "faststore/src/components/sections/HeroSection.tsx",
    "faststore/src/components/sections/DestaquesSection.tsx",
    "faststore/src/components/sections/NewsletterSection.tsx",
    "faststore/src/theme/tokens.ts",
    "faststore/src/theme/tokens.css",
    "faststore/cms/content.json",
    "faststore/redirects.json",
    "faststore/redirects.csv",
    "vtex/import-plan.json",
    "vtex/id-map.json",
    "relatorio-paridade.md",
    "store-ir-v1.json",
  ]) {
    assert.ok(names.includes(expected), `artefato ${expected}`);
  }
  // Checkout/admin próprios não geram página FastStore.
  assert.ok(!names.some((n) => /checkout|admin/i.test(n)));

  const home = artifacts.find((a) => a.filename.endsWith("HomePage.tsx"));
  assert.ok(home?.content.includes("<HeroSection />"));
  assert.ok(home?.content.includes("Sto**rhe**"));
  const hero = artifacts.find((a) => a.filename.endsWith("HeroSection.tsx"));
  assert.ok(hero?.content.includes("Ofertas da semana na Mini Loja"));
  assert.ok(hero?.content.includes("tokens.colors.primary"));
  const tokens = artifacts.find((a) => a.filename.endsWith("tokens.ts"));
  assert.ok(tokens?.content.includes("#14532d"));

  const cms = JSON.parse(
    artifacts.find((a) => a.filename === "faststore/cms/content.json")?.content ?? "{}",
  ) as { mode: string; entries: Array<{ url: string | null }> };
  assert.equal(cms.mode, "dry-run");
  assert.ok(cms.entries.some((e) => e.url === "/sobre"));

  const redirects = JSON.parse(
    artifacts.find((a) => a.filename === "faststore/redirects.json")?.content ?? "{}",
  ) as { redirects: Array<{ from: string; to: string; type: number }> };
  assert.ok(
    redirects.redirects.some(
      (r) => r.from === "/produtos/{slug}" && r.to === "/{slug}/p" && r.type === 301,
    ),
  );
  assert.ok(!redirects.redirects.some((r) => r.from === "/produtos"));

  assert.ok(reportMarkdown.includes("Relatório de paridade"));
  assert.ok(reportMarkdown.includes("nenhuma chamada foi feita à VTEX"));
  assert.ok(reportMarkdown.includes("não** AST de PHP"));
});

test("plano VTEX dry-run idempotente: rodar 2x gera o mesmo plano e o mesmo mapa", () => {
  const first = runFastStoreSlice(FIXTURE);
  const second = runFastStoreSlice(FIXTURE);
  const planOf = (r: typeof first) =>
    r.artifacts.find((a) => a.filename === "vtex/import-plan.json")?.content ?? "";
  const mapOf = (r: typeof first) =>
    r.artifacts.find((a) => a.filename === "vtex/id-map.json")?.content ?? "";
  assert.equal(planOf(first), planOf(second));
  assert.equal(mapOf(first), mapOf(second));

  const plan = JSON.parse(planOf(first)) as {
    mode: string;
    warning: string;
    steps: Array<{ order: number; resource: string; mode: string; idempotency: string }>;
  };
  assert.equal(plan.mode, "dry-run");
  assert.ok(plan.warning.includes("NENHUMA chamada foi feita à VTEX"));
  assert.deepEqual(
    plan.steps.map((s) => s.resource),
    ["categorias", "produtos", "skus", "precos", "estoque", "clientes", "pedidos-historico", "cupons-promocoes"],
  );
  for (const step of plan.steps) {
    assert.equal(step.mode, "dry-run");
    assert.ok(step.idempotency.includes("mapa de IDs"));
  }
  const idMap = JSON.parse(mapOf(first)) as {
    entries: Array<{ sourceKind: string; sourceId: string; targetId: string | null; strategy: string }>;
  };
  assert.ok(idMap.entries.some((e) => e.sourceKind === "model" && e.sourceId === "produtos"));
  assert.ok(idMap.entries.every((e) => e.targetId === null && e.strategy.length > 10));
});

test("segurança da fatia: .env nunca lido nem vazado nos artefatos", () => {
  const dir = mkdtempSync(join(tmpdir(), "storhe-fatia-"));
  try {
    cpSync(FIXTURE, dir, { recursive: true });
    writeFileSync(join(dir, ".env"), "APP_KEY=SEGREDO_DA_FATIA\nDB_PASSWORD=<redacted>\n");
    const scan = scanProject(dir);
    assert.ok(!scan.files.some((f) => f.path.startsWith(".env")));
    const result = runFastStoreSlice(dir);
    const everything =
      JSON.stringify(result.storeIr) +
      result.artifacts.map((a) => a.content).join("\n") +
      result.reportMarkdown;
    assert.ok(!everything.includes("SEGREDO_DA_FATIA"));
    assert.ok(!everything.includes("outro-segredo"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("API aceita target faststore e mantém shopify/vtex", async () => {
  const server = createAppServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const res = await fetch(`${base}/analyze`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: FIXTURE, target: "faststore" }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      target: string;
      storeIr: { version: string };
      summary: { pages: number; artifacts: number };
    };
    assert.equal(body.target, "faststore");
    assert.equal(body.storeIr.version, "store-ir/v1");
    assert.ok(body.summary.pages >= 4);
    assert.ok(body.summary.artifacts >= 10);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
