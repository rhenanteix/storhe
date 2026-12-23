import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { runFastStoreSlice } from "../src/faststore-slice";
import {
  MockVtexTransport,
  VtexHttpTransport,
  emptyImportState,
  renderImportReport,
  runVtexImport,
  vtexConfigFromEnv,
} from "../src/importers/vtex";
import {
  mapDumpToIr,
  maskDocument,
  maskEmail,
  parseMysqlDump,
  readDumpFile,
} from "../src/readers/mysql-dump";
import { createAppServer } from "../src/server";

const ROOT = join(__dirname, "..", "..");
const FIXTURE = join(ROOT, "fixtures", "mini-loja-laravel");
const DUMP = join(FIXTURE, "dump.sql");

test("dump: parser lê CREATE/INSERT multi-linha, escapes, NULL e INSERT sem colunas", () => {
  const parsed = parseMysqlDump(
    [
      "CREATE TABLE `produtos` (`id` bigint, `nome` varchar(255), `preco` decimal(10,2), PRIMARY KEY (`id`));",
      "INSERT INTO `produtos` (`id`, `nome`, `preco`) VALUES",
      "(1, 'Camiseta d\\'algodão', 79.90),",
      "(2, 'Estampa ''Vale''', NULL);",
      "CREATE TABLE `cupons` (`id` bigint, `codigo` varchar(50));",
      "INSERT INTO `cupons` VALUES (1, 'BEMVINDO10');",
      "SET FOREIGN_KEY_CHECKS=0;",
      "DROP TABLE `nada`;",
    ].join("\n"),
  );
  const produtos = parsed.tables.get("produtos");
  assert.equal(produtos?.rows.length, 2);
  assert.equal(produtos?.rows[0]?.["nome"], "Camiseta d'algodão");
  assert.equal(produtos?.rows[0]?.["preco"], 79.9);
  assert.equal(produtos?.rows[1]?.["nome"], "Estampa 'Vale'");
  assert.equal(produtos?.rows[1]?.["preco"], null);
  assert.equal(parsed.tables.get("cupons")?.rows[0]?.["codigo"], "BEMVINDO10");
  assert.equal(parsed.rowsRead, 3);
  assert.ok(parsed.statementsIgnored >= 2);
});

test("dump: limites de tamanho e linhas recusam leitura", () => {
  assert.throws(() => parseMysqlDump("x".repeat(100), { maxBytes: 10 }), /limite/);
  const many = "CREATE TABLE `t` (`id` int); INSERT INTO `t` VALUES (1),(2),(3);";
  assert.throws(() => parseMysqlDump(many, { maxRows: 2 }), /limite/);
});

test("dump da fixture popula a IR com dados reais e mapeamento com evidência", () => {
  const { data, questions } = readDumpFile(DUMP);
  assert.equal(data.counts["categories"], 3);
  assert.equal(data.counts["products"], 6);
  assert.equal(data.counts["skus"], 8); // 4 variações + 4 sintetizados
  assert.equal(data.counts["customers"], 3);
  assert.equal(data.counts["orders"], 4);
  assert.equal(data.counts["orderItems"], 7);
  assert.equal(data.counts["coupons"], 2);
  assert.equal(questions.length, 0);

  const camiseta = data.products.find((p) => p.slug === "camiseta-basica");
  assert.equal(camiseta?.price, 79.9);
  assert.equal(camiseta?.pricePromo, 59.9);
  assert.equal(camiseta?.description, "Camiseta d'algodão penteado, modelagem reta.");
  assert.ok((camiseta?.evidence[0]?.line ?? 0) >= 1);
  assert.equal(camiseta?.evidence[0]?.file, "dump.sql");

  const pedido = data.orders.find((o) => o.id === "2");
  assert.equal(pedido?.discount, 17.98);
  assert.equal(pedido?.shipping, 19.9);
  assert.equal(pedido?.items.length, 2);

  const mapping = data.mappings.find((m) => m.entity === "products");
  assert.equal(mapping?.table, "produtos");
  assert.equal(mapping?.columns["price"], "preco");
  assert.ok((mapping?.confidence ?? 0) >= 0.9);
});

test("dump: senha/hash/token nunca entram na IR nem em artefato; PII mascarada no relatório", () => {
  const result = runFastStoreSlice(FIXTURE, { dumpPath: DUMP });
  const everything =
    JSON.stringify(result.storeIr) +
    result.artifacts.map((a) => a.content).join("\n") +
    result.reportMarkdown;
  assert.ok(!everything.includes("hash-fake-da-fixture"), "hash vazou");
  assert.ok(!everything.includes("token-fake"), "token vazou");
  assert.deepEqual(result.storeIr.data?.source.droppedSensitiveColumns.sort(), [
    "clientes.remember_token",
    "clientes.senha",
  ]);
  // Relatório mascara e-mail/documento; IR guarda o e-mail para importar.
  assert.ok(result.reportMarkdown.includes("m***@exemplo.com.br"));
  assert.ok(!result.reportMarkdown.includes("maria.exemplo@exemplo.com.br"));
  assert.equal(maskEmail("maria.exemplo@exemplo.com.br"), "m***@exemplo.com.br");
  assert.equal(maskDocument("111.222.333-44"), "***44");
});

test("dump: mapeamento ambíguo vira pergunta e entidade fica fora; users pede confirmação", () => {
  const ambiguous = mapDumpToIr(
    parseMysqlDump(
      [
        "CREATE TABLE `clientes` (`id` bigint, `nome` varchar(50), `email` varchar(50));",
        "INSERT INTO `clientes` VALUES (1, 'A', 'a@exemplo.com');",
        "CREATE TABLE `customers` (`id` bigint, `name` varchar(50), `email` varchar(50));",
        "INSERT INTO `customers` VALUES (1, 'B', 'b@exemplo.com');",
      ].join("\n"),
    ),
    "dump.sql",
  );
  assert.equal(ambiguous.data.customers.length, 0);
  assert.ok(ambiguous.questions.some((q) => q.id === "data:ambiguo-customers"));

  const users = mapDumpToIr(
    parseMysqlDump(
      [
        "CREATE TABLE `users` (`id` bigint, `name` varchar(50), `email` varchar(50), `password` varchar(255));",
        "INSERT INTO `users` VALUES (1, 'Admin', 'admin@exemplo.com', 'hash-que-nao-vaza');",
      ].join("\n"),
    ),
    "dump.sql",
  );
  assert.equal(users.data.customers.length, 1);
  assert.ok(users.questions.some((q) => q.id === "data:confianca-customers"));
  assert.ok(!JSON.stringify(users.data).includes("hash-que-nao-vaza"));
});

test("importador mock: executa em ordem, idempotente na segunda rodada", async () => {
  const { storeIr } = runFastStoreSlice(FIXTURE, { dumpPath: DUMP });
  const mock = new MockVtexTransport();
  const first = await runVtexImport(storeIr, {
    transport: mock,
    state: emptyImportState("mock"),
    dryRun: false,
  });
  assert.equal(first.report.status, "concluido");
  const created = Object.values(first.report.totals).reduce((s, t) => s + t.created, 0);
  assert.equal(created, 43); // 3 cat + 1 marca + 6 prod + 8 sku + 8 preços + 8 estoque + 3 clientes + 2 cupons + 4 pedidos
  assert.equal(mock.store.size, 43);
  // Produto referencia a categoria já importada; SKU referencia o produto.
  const productPayload = mock.store.get("products:1")?.payload;
  assert.equal(productPayload?.["CategoryId"], mock.store.get("categories:1")?.targetId);
  const skuPayload = mock.store.get("skus:1")?.payload;
  assert.equal(skuPayload?.["ProductId"], mock.store.get("products:1")?.targetId);

  const second = await runVtexImport(storeIr, {
    transport: mock,
    state: first.state,
    dryRun: false,
  });
  const created2 = Object.values(second.report.totals).reduce((s, t) => s + t.created, 0);
  const updated2 = Object.values(second.report.totals).reduce((s, t) => s + t.updated, 0);
  assert.equal(created2, 0);
  assert.equal(updated2, 43);
  assert.equal(mock.store.size, 43, "segunda rodada duplicou registro");

  const markdown = renderImportReport(second.report, storeIr);
  assert.ok(markdown.includes("m***@exemplo.com.br"));
  assert.ok(!markdown.includes("maria.exemplo@exemplo.com.br"));
  assert.ok(!JSON.stringify(second.state).includes("exemplo.com.br"), "estado com PII");
});

test("importador: falha no meio interrompe, estado retoma sem duplicar", async () => {
  const { storeIr } = runFastStoreSlice(FIXTURE, { dumpPath: DUMP });
  const mock = new MockVtexTransport({ failOnce: new Set(["skus:2"]) });
  const saved: string[] = [];
  const first = await runVtexImport(storeIr, {
    transport: mock,
    state: emptyImportState("mock"),
    dryRun: false,
    saveState: (s) => saved.push(JSON.stringify(s)),
  });
  assert.equal(first.report.status, "interrompido");
  assert.ok(saved.length > 0, "estado não foi persistido durante a execução");
  const doneBefore = Object.keys(first.state.entries).length;
  assert.ok(doneBefore > 0 && doneBefore < 43);

  const resumed = await runVtexImport(storeIr, {
    transport: mock,
    state: first.state,
    dryRun: false,
  });
  assert.equal(resumed.report.status, "concluido");
  assert.equal(mock.store.size, 43);
  const createdResumed = Object.values(resumed.report.totals).reduce(
    (s, t) => s + t.created,
    0,
  );
  assert.equal(createdResumed, 43 - doneBefore);
});

test("importador: dry-run não chama transporte; sem dados recusa; estado de outro transporte recusa", async () => {
  const { storeIr } = runFastStoreSlice(FIXTURE, { dumpPath: DUMP });
  const dry = await runVtexImport(storeIr, {
    state: emptyImportState("dry-run"),
    dryRun: true,
  });
  assert.equal(dry.report.status, "planejado");
  const planned = Object.values(dry.report.totals).reduce((s, t) => s + t.planned, 0);
  assert.equal(planned, 43);

  const semDados = runFastStoreSlice(FIXTURE).storeIr;
  await assert.rejects(
    runVtexImport(semDados, { state: emptyImportState("mock"), dryRun: true }),
    /--dump/,
  );

  const mock = new MockVtexTransport();
  const state = emptyImportState("vtex-http");
  state.entries["categories:1"] = {
    resource: "categories",
    sourceId: "1",
    targetId: "123",
    action: "created",
    at: new Date().toISOString(),
  };
  await assert.rejects(
    runVtexImport(storeIr, { transport: mock, state, dryRun: false }),
    /outro arquivo de estado/,
  );
});

test("importador HTTP: credencial só de ambiente e headers corretos sem vazar no erro", async () => {
  assert.throws(() => vtexConfigFromEnv({}), /VTEX_ACCOUNT/);
  const config = vtexConfigFromEnv({
    VTEX_ACCOUNT: "loja-exemplo",
    VTEX_APP_KEY: "chave-de-teste",
    VTEX_APP_TOKEN: "token-de-teste",
  });
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ Id: 987 }), { status: 201 });
  }) as typeof fetch;
  const transport = new VtexHttpTransport(config, fakeFetch);
  const result = await transport.upsert(
    "products",
    "1",
    { Name: "Camiseta" },
    undefined,
  );
  assert.equal(result.targetId, "987");
  assert.equal(result.action, "created");
  assert.ok(calls[0]?.url.startsWith("https://loja-exemplo.vtexcommercestable.com.br/"));
  const headers = calls[0]?.init.headers as Record<string, string>;
  assert.equal(headers["X-VTEX-API-AppKey"], "chave-de-teste");

  const failing = new VtexHttpTransport(
    config,
    (async () => new Response("erro interno", { status: 500 })) as typeof fetch,
  );
  await assert.rejects(
    failing.upsert("products", "1", { Name: "X" }, undefined),
    (error: Error) => {
      assert.ok(!error.message.includes("token-de-teste"), "credencial vazou no erro");
      return /500/.test(error.message);
    },
  );
});

test("FastStore gerado compila com tsc e preview renderiza produto real do dump", () => {
  const result = runFastStoreSlice(FIXTURE, { dumpPath: DUMP });
  // Dentro do repo para o Node resolver react a partir do node_modules local.
  const dir = mkdtempSync(join(ROOT, ".tmp-faststore-preview-"));
  try {
    for (const artifact of result.artifacts) {
      if (!artifact.filename.startsWith("faststore/")) continue;
      const destination = join(dir, artifact.filename);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, artifact.content);
    }
    const tsc = join(ROOT, "node_modules", "typescript", "bin", "tsc");
    execFileSync(process.execPath, [tsc, "-p", join(dir, "faststore", "tsconfig.json"), "--noEmit"], {
      cwd: ROOT,
      stdio: "pipe",
    });
    const buildDir = join(dir, "build");
    execFileSync(
      process.execPath,
      [
        tsc,
        "--ignoreConfig",
        join(dir, "faststore", "src", "preview.tsx"),
        "--outDir",
        buildDir,
        "--module",
        "commonjs",
        "--jsx",
        "react-jsx",
        "--target",
        "es2022",
        "--skipLibCheck",
        "--esModuleInterop",
      ],
      { cwd: ROOT, stdio: "pipe" },
    );
    const previewPath = join(buildDir, "preview.js");
    assert.ok(existsSync(previewPath));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const preview = require(previewPath) as {
      renderPreviewHtml: () => string;
      previewProducts: Array<{ name: string }>;
    };
    const html = preview.renderPreviewHtml();
    assert.ok(html.includes("Camiseta Básica"), "produto do dump não renderizou");
    assert.ok(/59,90/.test(html), "preço promocional não renderizou");
    assert.equal(preview.previewProducts.length, 6);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("API: POST /analyze faststore aceita dumpPath e devolve dados", async () => {
  const server = createAppServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const response = await fetch(`http://127.0.0.1:${address.port}/analyze`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: FIXTURE, target: "faststore", dumpPath: DUMP }),
    });
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      summary: { dataCounts?: Record<string, number> };
      storeIr: { data?: { products: unknown[] } };
    };
    assert.equal(body.summary.dataCounts?.["products"], 6);
    assert.equal(body.storeIr.data?.products.length, 6);
    assert.ok(!JSON.stringify(body).includes("hash-fake-da-fixture"));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("CLI import: dry-run por padrão e --execute sem credencial recusa explicando", () => {
  const dir = mkdtempSync(join(tmpdir(), "storhe-cli-"));
  try {
    const result = runFastStoreSlice(FIXTURE, { dumpPath: DUMP });
    const irPath = join(dir, "store-ir-v1.json");
    writeFileSync(irPath, JSON.stringify(result.storeIr));
    const cli = join(ROOT, "dist", "src", "cli.js");
    const dry = execFileSync(
      process.execPath,
      [cli, "import", "--target", "vtex", "--ir", irPath],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.ok(dry.includes("dry-run"));
    assert.ok(dry.includes("planejados=43"));

    const env = { ...process.env };
    delete env["VTEX_ACCOUNT"];
    delete env["VTEX_APP_KEY"];
    delete env["VTEX_APP_TOKEN"];
    assert.throws(
      () =>
        execFileSync(
          process.execPath,
          [cli, "import", "--target", "vtex", "--ir", irPath, "--execute"],
          { cwd: ROOT, encoding: "utf8", env, stdio: "pipe" },
        ),
      (error: { stderr?: string }) => /VTEX_ACCOUNT/.test(String(error.stderr ?? "")),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
