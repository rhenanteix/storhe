#!/usr/bin/env node
/**
 * Harness da prova real: clona lojas open source reais (shallow) numa pasta
 * ignorada pelo git e roda o analyze da Sto**rhe** sobre elas, imprimindo
 * as métricas medidas. Nenhum código de terceiros é executado, instalado
 * ou commitado — o analyze é leitura de texto pelo nosso próprio motor.
 *
 * Uso:
 *   npm run prova-real                 # clona se faltar e analisa
 *   npm run prova-real -- --skip-clone # usa clones existentes
 *   npm run prova-real -- --out pasta  # onde ficam clones e saídas
 *
 * Relatório e leitura dos números: docs/prova-real.md
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const skipClone = args.includes("--skip-clone");
const outIndex = args.indexOf("--out");
const base = resolve(ROOT, outIndex >= 0 ? args[outIndex + 1] : "prova-real");

const STORES = [
  { name: "bagisto", url: "https://github.com/bagisto/bagisto.git" },
  { name: "commerce", url: "https://github.com/vercel/commerce.git" },
];

mkdirSync(base, { recursive: true });

function countBy(items, key) {
  const counts = {};
  for (const item of items) counts[item[key]] = (counts[item[key]] ?? 0) + 1;
  return counts;
}

for (const store of STORES) {
  const dir = join(base, store.name);
  if (!existsSync(dir)) {
    if (skipClone) {
      console.error(`Clone ausente e --skip-clone ativo: ${dir}`);
      process.exit(1);
    }
    console.log(`Clonando ${store.url} (shallow)…`);
    execFileSync("git", ["clone", "--depth", "1", store.url, dir], { stdio: "inherit" });
  }
  const out = join(base, `saida-${store.name}`);
  const started = Date.now();
  const output = execFileSync(
    process.execPath,
    [join(ROOT, "dist/src/cli.js"), "analyze", dir, "--target", "faststore", "--out", out],
    { encoding: "utf8" },
  );
  const seconds = ((Date.now() - started) / 1000).toFixed(2);
  console.log(output.trim());
  const ir = JSON.parse(readFileSync(join(out, "store-ir-v1.json"), "utf8"));
  console.log(`\n== ${store.name} (${seconds}s) ==`);
  console.log(
    `arquivos lidos ${ir.source.filesScanned}, ignorados ${ir.source.filesSkipped}, ` +
      `leitores ${ir.source.readersUsed.join(", ")}, frameworks ${ir.source.frameworks.join(", ") || "—"}`,
  );
  for (const warning of ir.source.warnings) console.log(`  aviso: ${warning}`);
  console.log(
    `rotas ${ir.backend.routes.length} ${JSON.stringify(countBy(ir.backend.routes, "area"))}, ` +
      `models ${ir.backend.models.length}, tabelas ${ir.backend.tables.length}, ` +
      `code units ${ir.backend.codeUnits.length}`,
  );
  console.log(
    `integrações: ${ir.backend.integrations.map((i) => i.name).join(", ") || "nenhuma"}`,
  );
  for (const rule of ir.rules) {
    console.log(`  regra ${rule.id} (${rule.confidence}) — ${rule.title}`);
  }
  console.log(
    `páginas ${ir.presentation.pages.length} ${JSON.stringify(countBy(ir.presentation.pages, "type"))}, ` +
      `com URL ${ir.presentation.pages.filter((p) => p.url).length}`,
  );
  console.log(
    `seções ${ir.presentation.sections.length} ${JSON.stringify(countBy(ir.presentation.sections, "classification"))}, ` +
      `interações ${ir.presentation.interactions.length} ${JSON.stringify(countBy(ir.presentation.interactions, "kind"))}`,
  );
  console.log(`perguntas para humano: ${ir.questions.length}`);
}
