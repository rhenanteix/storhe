import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runFastStoreSlice } from "../src/faststore-slice";
import { generateFastStore } from "../src/generators/faststore";
import { checkRhe, compileRhe, decompileToRhe, RheError } from "../src/rhe";
import { validateStoreIrV1 } from "../src/store-ir-v1";

const ROOT = join(__dirname, "..", "..");
const FIXTURE = join(ROOT, "fixtures", "mini-loja-laravel");
const EXAMPLE = join(ROOT, "examples", "mini-loja.rhe");
const CLI = join(ROOT, "dist", "src", "cli.js");

function expectRheError(source: string, pattern: RegExp): void {
  assert.throws(
    () => compileRhe(source),
    (error: unknown) => {
      assert.ok(error instanceof RheError, `esperado RheError, veio ${String(error)}`);
      assert.match(error.message, pattern);
      assert.match(error.message, /linha [0-9]+, coluna [0-9]+/);
      return true;
    },
  );
}

test("linguagem .rhe: exemplo da Mini Loja compila para IR válida", () => {
  const ir = compileRhe(readFileSync(EXAMPLE, "utf8"), { sourceName: "mini-loja.rhe" });
  assert.equal(validateStoreIrV1(ir).valid, true);
  assert.deepEqual(ir.store, { name: "Mini Loja", currency: "BRL", locale: "pt-BR" });
  assert.equal(ir.rules.length, 7);
  assert.equal(ir.presentation.pages.length, 5);
  assert.equal(ir.redirects?.length, 2);
  const frete = ir.rules.find((r) => r.id === "rule:frete-gratis");
  assert.deepEqual(frete?.condition, {
    type: "subtotal_gte",
    value: 299,
    description: "Subtotal maior ou igual a R$ 299",
  });
  assert.equal(frete?.effect?.type, "free_shipping");
  const pontos = ir.rules.find((r) => r.kind === "loyalty" && r.effect?.type === "points_per_amount");
  assert.equal(pontos?.effect?.value, 10);
});

test("linguagem .rhe: ida e volta do exemplo é idêntica e canônica estável", () => {
  const ir = compileRhe(readFileSync(EXAMPLE, "utf8"), { sourceName: "mini-loja.rhe" });
  const rhe = decompileToRhe(ir);
  const recompiled = compileRhe(rhe, { sourceName: "loja.rhe" });
  assert.deepEqual(recompiled, ir);
  assert.equal(decompileToRhe(recompiled), rhe);
});

test("linguagem .rhe: IR analisada com dados faz ida e volta idêntica", () => {
  const { storeIr } = runFastStoreSlice(FIXTURE, { dumpPath: join(FIXTURE, "dump.sql") });
  const rhe = decompileToRhe(storeIr);
  const recompiled = compileRhe(rhe, { sourceName: "loja.rhe" });
  assert.deepEqual(recompiled, storeIr);
  assert.equal(decompileToRhe(recompiled), rhe);
});

test("linguagem .rhe: artefato loja.rhe da análise compila e não leva PII", () => {
  const result = runFastStoreSlice(FIXTURE, { dumpPath: join(FIXTURE, "dump.sql") });
  const artifact = result.artifacts.find((a) => a.filename === "loja.rhe");
  assert.ok(artifact, "analyze faststore deve emitir loja.rhe");
  assert.equal(checkRhe(artifact.content), null);
  const customer = result.storeIr.data?.customers[0];
  assert.ok(customer);
  assert.ok(!artifact.content.includes(customer.email), "e-mail de cliente não pode ir para o loja.rhe");
  const ir = compileRhe(artifact.content);
  assert.equal(ir.data, undefined);
  assert.equal(ir.rules.length, result.storeIr.rules.length);
  assert.equal(ir.presentation.pages.length, result.storeIr.presentation.pages.length);
});

test("linguagem .rhe: condições compostas and/or/not viram expressão tipada", () => {
  const ir = compileRhe(
    [
      "rhe 1",
      'store "Loja" { currency BRL locale pt-BR }',
      "rule vip {",
      "  kind discount",
      '  when customer.group == "vip" and cart.subtotal >= 100 or not coupon.applied',
      "  then discount 15%",
      "}",
    ].join("\n"),
  );
  assert.equal(ir.rules[0]?.condition?.type, "expression");
  assert.equal(
    ir.rules[0]?.condition?.value,
    'customer.group == "vip" and cart.subtotal >= 100 or not coupon.applied',
  );
  const rhe = decompileToRhe(ir);
  assert.deepEqual(compileRhe(rhe), ir);
});

test("linguagem .rhe: erros de sintaxe e tipos com linha:coluna em pt-BR", () => {
  expectRheError('store "Loja" { }', /cabeçalho de versão/);
  expectRheError("rhe 2\n", /não suportada/);
  expectRheError('rhe 1\nstore "Loja { }', /sem aspas de fechamento/);
  expectRheError("rhe 1\nbloco_que_nao_existe x { }", /Bloco desconhecido/);
  expectRheError(
    'rhe 1\nstore "Loja" { moeda BRL }',
    /Atributo "moeda" não existe em store/,
  );
  expectRheError(
    "rhe 1\nrule x {\n  when carrinho.total >= 10\n  then discount 10%\n}",
    /Campo desconhecido na condição: "carrinho\.total"/,
  );
  expectRheError(
    'rhe 1\nrule x {\n  when cart.subtotal >= "cem"\n  then discount 10%\n}',
    /deve ser comparado com número/,
  );
  expectRheError(
    "rhe 1\nrule x {\n  when customer.group > 3\n  then discount 10%\n}",
    /só aceita == ou !=/,
  );
  expectRheError(
    "rhe 1\nrule x {\n  when cart.subtotal\n  then discount 10%\n}",
    /precisa de comparação/,
  );
  expectRheError(
    "rhe 1\nrule x {\n  then discount 10\n}",
    /then discount .* deve ser/,
  );
  expectRheError(
    "rhe 1\npage home \"/\" {\n  section hero { class inventada }\n}",
    /"class" inválido/,
  );
  expectRheError(
    "rhe 1\nrule x {\n  confidence 1.5\n  then discount 10%\n}",
    /confidence .* entre 0 e 1/,
  );
  expectRheError(
    'rhe 1\npage a "/x" { }\npage b "/x" { }',
    /rota de página duplicado/,
  );
  expectRheError(
    'rhe 1\nredirect "/a" -> "/a" 301',
    /Redirect para si mesmo|Store IR inválida/,
  );
});

test("linguagem .rhe: redirect declarado vence a heurística do gerador", () => {
  const ir = compileRhe(
    [
      "rhe 1",
      'store "Loja" { currency BRL locale pt-BR }',
      'page produtos "/produtos" { type plp class generated-section }',
      'route GET "/produtos" { area storefront }',
      'redirect "/produtos" -> "/colecao" 301 { note "Decisão humana." }',
    ].join("\n"),
  );
  const artifacts = generateFastStore(ir);
  const redirects = JSON.parse(
    artifacts.find((a) => a.filename === "faststore/redirects.json")?.content ?? "{}",
  ) as { redirects: Array<{ from: string; to: string; note: string }> };
  const declared = redirects.redirects.find((r) => r.from === "/produtos");
  assert.equal(declared?.to, "/colecao");
  assert.equal(declared?.note, "Decisão humana.");
});

test("CLI .rhe: compile, decompile e check com exit codes", () => {
  const dir = mkdtempSync(join(tmpdir(), "storhe-rhe-"));
  const irPath = join(dir, "store-ir.json");
  const rhePath = join(dir, "loja.rhe");
  const compileOut = execFileSync("node", [CLI, "compile", EXAMPLE, "--out", irPath], {
    encoding: "utf8",
  });
  assert.match(compileOut, /IR store-ir\/v1 válida/);
  execFileSync("node", [CLI, "decompile", irPath, "--out", rhePath], { encoding: "utf8" });
  const checkOut = execFileSync("node", [CLI, "check", rhePath], { encoding: "utf8" });
  assert.match(checkOut, /válida/);

  const badPath = join(dir, "ruim.rhe");
  writeFileSync(badPath, "rhe 1\nrule x {\n  when campo.inexistente >= 1\n  then discount 10%\n}\n");
  const bad = spawnSync("node", [CLI, "check", badPath], { encoding: "utf8" });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /Campo desconhecido/);
  assert.match(bad.stderr, /linha 3, coluna 8/);
});
