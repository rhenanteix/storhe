import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { analyzeProject } from "../src/analyze";
import { MAX_FILES, scanProject } from "../src/scanner";
import { createAppServer } from "../src/server";

const FIXTURE = join(__dirname, "..", "..", "fixtures", "mini-loja-laravel");

test("detecta stack Laravel/PHP + Vue/TS da fixture", () => {
  const { plan } = analyzeProject(FIXTURE, "shopify");
  assert.equal(plan.storeIrVersion, "store-ir/v0");
  assert.ok(plan.source.stack.languages.includes("PHP"));
  assert.ok(plan.source.stack.languages.includes("TypeScript"));
  assert.ok(plan.source.stack.frameworks.includes("Laravel"));
  assert.ok(plan.source.stack.frameworks.includes("Vue"));
  assert.equal(plan.source.stack.phpVersion, "^8.2");
});

test("inventário encontra entidades, rotas, views, regras e integrações com evidência", () => {
  const { plan } = analyzeProject(FIXTURE, "shopify");
  const kinds = plan.inventory.entities.map((e) => e.kind);
  for (const kind of ["product", "category", "customer", "order", "coupon", "cart"]) {
    assert.ok(kinds.includes(kind as never), `entidade ${kind} deveria existir`);
  }
  const produto = plan.inventory.entities.find((e) => e.kind === "product");
  assert.ok(produto?.fields.includes("preco"));
  assert.ok(produto && produto.evidence.length >= 2, "model + migration como evidência");

  assert.ok(plan.inventory.routes.some((r) => r.path === "/produtos/{slug}" && r.area === "storefront"));
  assert.ok(plan.inventory.routes.some((r) => r.path === "/checkout" && r.area === "checkout"));
  assert.ok(plan.inventory.routes.some((r) => r.path === "/admin" && r.area === "admin"));
  assert.ok(plan.inventory.views.some((v) => v.name === "home" && v.technology === "blade"));

  const ruleKinds = plan.inventory.rules.map((r) => r.kind);
  for (const kind of ["discount", "coupon", "shipping", "payment", "loyalty"]) {
    assert.ok(ruleKinds.includes(kind as never), `regra ${kind} deveria existir`);
  }
  assert.ok(plan.inventory.integrations.some((i) => i.name === "Mercado Pago"));
});

test("classificação descarta carrinho/checkout/admin e migra dados", () => {
  const { plan } = analyzeProject(FIXTURE, "shopify");
  const byName = new Map(plan.classifications.map((c) => [c.name, c.classification]));
  assert.equal(byName.get("CarrinhoItem"), "discard");
  assert.equal(byName.get("GET /checkout"), "discard");
  assert.equal(byName.get("GET /admin"), "discard");
  assert.equal(byName.get("Produto"), "migrate-data");
  assert.equal(byName.get("Cliente"), "migrate-data");
  assert.equal(byName.get("Pedido"), "migrate-data");
  assert.equal(byName.get("home"), "generate-theme");
  // Service sem regra reconhecida cai no resíduo honesto: manual.
  assert.equal(byName.get("RelatorioCustomService"), "manual-rewrite");
  for (const item of plan.classifications) {
    assert.ok(item.confidence > 0 && item.confidence <= 1);
    assert.ok(item.effortHoursEstimate.max >= item.effortHoursEstimate.min);
    assert.ok(item.rationale.length > 10);
  }
});

test("gerador Shopify produz CSV, redirects, seção Liquid e mapa", () => {
  const { plan } = analyzeProject(FIXTURE, "shopify");
  const names = plan.artifacts.map((a) => a.filename);
  assert.ok(names.includes("shopify-products-template.csv"));
  assert.ok(names.includes("shopify-redirects.csv"));
  assert.ok(names.some((n) => n.endsWith(".liquid")));
  assert.ok(names.includes("shopify-migration-map.json"));

  const csv = plan.artifacts.find((a) => a.filename === "shopify-products-template.csv");
  assert.ok(csv?.content.startsWith("Handle,Title,"));
  const redirects = plan.artifacts.find((a) => a.filename === "shopify-redirects.csv");
  assert.ok(redirects?.content.includes("/produtos/{slug},/products/{slug}"));
  const liquid = plan.artifacts.find((a) => a.filename.endsWith(".liquid"));
  assert.ok(liquid?.content.includes("{% schema %}"));
});

test("gerador VTEX produz mapeamento, redirects e manifest de app", () => {
  const { plan } = analyzeProject(FIXTURE, "vtex");
  const names = plan.artifacts.map((a) => a.filename);
  assert.ok(names.includes("vtex-catalog-mapping.json"));
  assert.ok(names.includes("vtex-redirects.json"));
  assert.ok(names.includes("vtex-io-app/manifest.json"));

  const mapping = JSON.parse(
    plan.artifacts.find((a) => a.filename === "vtex-catalog-mapping.json")?.content ?? "{}",
  ) as { entities: Array<{ kind: string; vtexResource: string }> };
  assert.ok(mapping.entities.some((e) => e.kind === "product" && e.vtexResource.includes("SKU")));

  const redirects = JSON.parse(
    plan.artifacts.find((a) => a.filename === "vtex-redirects.json")?.content ?? "{}",
  ) as { redirects: Array<{ from: string; to: string; type: number }> };
  assert.ok(redirects.redirects.some((r) => r.from === "/produtos/{slug}" && r.to === "/{slug}/p" && r.type === 301));

  const manifest = JSON.parse(
    plan.artifacts.find((a) => a.filename === "vtex-io-app/manifest.json")?.content ?? "{}",
  ) as { builders: Record<string, string> };
  assert.ok(manifest.builders["store"]);
});

test("relatório Markdown em pt-BR traz resumo e limitações", () => {
  const { reportMarkdown } = analyzeProject(FIXTURE, "vtex");
  assert.ok(reportMarkdown.includes("# Plano de migração: mini-loja-laravel → VTEX"));
  assert.ok(reportMarkdown.includes("Store IR"));
  assert.ok(reportMarkdown.includes("heurística"));
  assert.ok(reportMarkdown.includes("ainda NÃO faz"));
});

test("não lê nem vaza segredo de .env e ignora vendor/node_modules/.git", () => {
  const dir = mkdtempSync(join(tmpdir(), "migrei-teste-"));
  try {
    cpSync(FIXTURE, dir, { recursive: true });
    writeFileSync(join(dir, ".env"), "APP_KEY=SEGREDO_QUE_NAO_PODE_VAZAR\nDB_PASSWORD=outro-segredo\n");
    mkdirSync(join(dir, "vendor", "pacote"), { recursive: true });
    writeFileSync(join(dir, "vendor", "pacote", "Codigo.php"), "<?php // desconto cupom frete");
    mkdirSync(join(dir, "node_modules", "pacote"), { recursive: true });
    writeFileSync(join(dir, "node_modules", "pacote", "index.js"), "// assinatura fidelidade");
    mkdirSync(join(dir, ".git"), { recursive: true });
    writeFileSync(join(dir, ".git", "config"), "segredo-git");

    const { plan, reportMarkdown } = analyzeProject(dir, "shopify");
    const everything = JSON.stringify(plan) + reportMarkdown;
    assert.ok(!everything.includes("SEGREDO_QUE_NAO_PODE_VAZAR"));
    assert.ok(!everything.includes("outro-segredo"));
    assert.ok(!everything.includes("vendor/pacote"));
    assert.ok(!everything.includes("node_modules/pacote"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("scanner respeita limite de arquivos e de tamanho", () => {
  const dir = mkdtempSync(join(tmpdir(), "migrei-limite-"));
  try {
    for (let i = 0; i < MAX_FILES + 5; i += 1) {
      writeFileSync(join(dir, `arquivo-${i}.php`), "<?php // x");
    }
    writeFileSync(join(dir, "grande.php"), `<?php ${"x".repeat(600 * 1024)}`);
    const scan = scanProject(dir);
    assert.ok(scan.files.length <= MAX_FILES);
    assert.ok(scan.warnings.some((w) => w.includes("Limite")));
    assert.ok(!scan.files.some((f) => f.path === "grande.php"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("API: health, análise válida e validação de entrada", async () => {
  const server = createAppServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    const healthBody = (await health.json()) as { status: string };
    assert.equal(healthBody.status, "ok");

    const ok = await fetch(`${base}/analyze`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: FIXTURE, target: "vtex" }),
    });
    assert.equal(ok.status, 200);
    const okBody = (await ok.json()) as { plan: { target: string }; reportMarkdown: string };
    assert.equal(okBody.plan.target, "vtex");
    assert.ok(okBody.reportMarkdown.includes("VTEX"));

    const badTarget = await fetch(`${base}/analyze`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: FIXTURE, target: "magento" }),
    });
    assert.equal(badTarget.status, 400);

    const badPath = await fetch(`${base}/analyze`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "/pasta/que/nao/existe", target: "shopify" }),
    });
    assert.equal(badPath.status, 400);

    const notFound = await fetch(`${base}/qualquer`);
    assert.equal(notFound.status, 404);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
