import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { analyzeProject } from "./analyze";
import { runFastStoreSlice } from "./faststore-slice";
import {
  MockVtexTransport,
  VtexHttpTransport,
  emptyImportState,
  renderImportReport,
  runVtexImport,
  vtexConfigFromEnv,
  type ImportState,
  type VtexTransport,
} from "./importers/vtex";
import { checkRhe, compileRhe, decompileToRhe } from "./rhe";
import { startServer } from "./server";
import type { StoreIrV1 } from "./store-ir-v1";
import type { Target } from "./types";

/**
 * CLI do motor de migração.
 *   analyze <pasta> --target shopify|vtex|faststore [--dump dump.sql] [--out pasta]
 *   import --target vtex --ir store-ir-v1.json [--state estado.json]
 *          [--report relatorio.md] [--dry-run | --execute [--mock]]
 *   compile loja.rhe [--out store-ir.json]
 *   decompile store-ir-v1.json [--out loja.rhe]
 *   check loja.rhe
 *   serve [--port 3333]
 *
 * A linguagem .rhe é a forma legível/editável da Store IR: compile gera a
 * IR JSON, decompile faz o caminho de volta, check só valida. A análise
 * faststore emite loja.rhe junto dos artefatos (sem dados de clientes).
 *
 * --target faststore roda a fatia Laravel+Blade → VTEX/FastStore; com --dump
 * a Store IR ganha os dados reais do banco (senha/hash descartados).
 * import é dry-run por padrão; --execute exige credenciais VTEX só de
 * variáveis de ambiente (VTEX_ACCOUNT/VTEX_APP_KEY/VTEX_APP_TOKEN), ou
 * --mock para executar contra o transporte em memória (teste/demo).
 */

function usage(): void {
  console.log(
    [
      "Uso:",
      "  node dist/src/cli.js analyze <pasta-do-projeto> --target shopify|vtex|faststore [--dump dump.sql] [--out pasta-de-saida]",
      "  node dist/src/cli.js import --target vtex --ir store-ir-v1.json [--state estado.json] [--report relatorio.md] [--dry-run | --execute [--mock]]",
      "  node dist/src/cli.js compile loja.rhe [--out store-ir.json]",
      "  node dist/src/cli.js decompile store-ir-v1.json [--out loja.rhe]",
      "  node dist/src/cli.js check loja.rhe",
      "  node dist/src/cli.js serve [--port 3333]",
      "",
      "Exemplo (demo): npm run demo",
    ].join("\n"),
  );
}

function argValue(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

function runAnalyze(args: string[]): number {
  const projectPath = args[0];
  const target = argValue(args, "--target");
  const out = argValue(args, "--out");
  const dump = argValue(args, "--dump");

  if (!projectPath || projectPath.startsWith("--")) {
    console.error("Informe a pasta do projeto a analisar.");
    usage();
    return 1;
  }
  if (target !== "shopify" && target !== "vtex" && target !== "faststore") {
    console.error("Informe --target shopify, vtex ou faststore.");
    return 1;
  }
  if (!existsSync(projectPath) || !statSync(projectPath).isDirectory()) {
    console.error(`Pasta não encontrada: ${projectPath}`);
    return 1;
  }
  if (dump && target !== "faststore") {
    console.error("--dump hoje alimenta a fatia faststore (Store IR v1 com dados). Use --target faststore.");
    return 1;
  }
  if (dump && (!existsSync(dump) || !statSync(dump).isFile())) {
    console.error(`Dump não encontrado: ${dump}`);
    return 1;
  }

  if (target === "faststore") {
    const result = runFastStoreSlice(projectPath, dump ? { dumpPath: dump } : {});
    if (out) {
      mkdirSync(out, { recursive: true });
      for (const artifact of result.artifacts) {
        const destination = join(out, artifact.filename);
        mkdirSync(dirname(destination), { recursive: true });
        writeFileSync(destination, artifact.content);
      }
      console.log(
        `Fatia FastStore gerada em ${out}/ (store-ir-v1.json, relatorio-paridade.md + ${result.artifacts.length} artefatos no total)`,
      );
    } else {
      console.log(result.reportMarkdown);
    }
    const s = result.summary;
    const dataSummary = s.dataCounts
      ? ` | dados do dump: ${s.dataCounts["categories"] ?? 0} categorias, ${s.dataCounts["products"] ?? 0} produtos, ` +
        `${s.dataCounts["skus"] ?? 0} SKUs, ${s.dataCounts["customers"] ?? 0} clientes, ` +
        `${s.dataCounts["orders"] ?? 0} pedidos, ${s.dataCounts["coupons"] ?? 0} cupons`
      : "";
    console.log(
      `Resumo ${result.storeIr.source.projectName} → faststore: ` +
        `${s.pages} páginas, ${s.sections} seções, ${s.rules} regras, ${s.routes} rotas, ` +
        `${s.models} models, ${s.tables} tabelas, ${s.artifacts} artefatos, ` +
        `${s.questions} perguntas para humano${dataSummary} | IR ${result.storeIr.version} válida`,
    );
    return 0;
  }

  const { plan, reportMarkdown } = analyzeProject(projectPath, target as Target);

  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "plano-migracao.json"), JSON.stringify(plan, null, 2) + "\n");
    writeFileSync(join(out, "relatorio-migracao.md"), reportMarkdown);
    for (const artifact of plan.artifacts) {
      const destination = join(out, artifact.filename);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, artifact.content);
    }
    console.log(`Plano gerado em ${out}/ (plano-migracao.json, relatorio-migracao.md + ${plan.artifacts.length} artefatos)`);
  } else {
    console.log(reportMarkdown);
  }

  const s = plan.summary.byClassification;
  console.log(
    `Resumo ${plan.source.projectName} → ${target}: ` +
      `${plan.inventory.entities.length} entidades, ${plan.inventory.routes.length} rotas, ` +
      `${plan.inventory.rules.length} regras, ${plan.inventory.integrations.length} integrações | ` +
      `migrar-dado=${s["migrate-data"]} tema=${s["generate-theme"]} app=${s["generate-app"]} ` +
      `nativo=${s.native} descartar=${s.discard} manual=${s["manual-rewrite"]} | ` +
      `esforço estimado ${plan.summary.effortHoursEstimate.min}–${plan.summary.effortHoursEstimate.max}h (heurística)`,
  );
  return 0;
}

function loadImportState(path: string | undefined, transportName: string): ImportState {
  if (path && existsSync(path)) {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as ImportState;
    if (parsed.version !== 1 || parsed.target !== "vtex" || typeof parsed.entries !== "object") {
      throw new Error(`Arquivo de estado inválido: ${path}`);
    }
    return parsed;
  }
  return emptyImportState(transportName);
}

function saveImportState(path: string, state: ImportState): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n");
  renameSync(tmp, path);
}

async function runImport(args: string[]): Promise<number> {
  const target = argValue(args, "--target");
  const irPath = argValue(args, "--ir");
  const statePath = argValue(args, "--state");
  const reportPath = argValue(args, "--report");
  const execute = args.includes("--execute");
  const mock = args.includes("--mock");
  const dryRun = !execute;

  if (target !== "vtex") {
    console.error("Informe --target vtex (único importador executável hoje).");
    return 1;
  }
  if (!irPath || !existsSync(irPath)) {
    console.error("Informe --ir caminho/store-ir-v1.json gerado pela análise com --dump.");
    return 1;
  }
  if (args.includes("--dry-run") && execute) {
    console.error("Use --dry-run ou --execute, não os dois.");
    return 1;
  }

  let transport: VtexTransport | undefined;
  if (execute && mock) {
    transport = new MockVtexTransport();
  } else if (execute) {
    try {
      transport = new VtexHttpTransport(vtexConfigFromEnv());
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      return 1;
    }
  }

  const ir = JSON.parse(readFileSync(irPath, "utf8")) as StoreIrV1;
  const state = loadImportState(statePath, transport?.name ?? "dry-run");
  const { report } = await runVtexImport(ir, {
    ...(transport ? { transport } : {}),
    state,
    dryRun,
    ...(statePath && !dryRun
      ? { saveState: (s: ImportState) => saveImportState(statePath, s) }
      : {}),
  });

  const markdown = renderImportReport(report, ir);
  if (reportPath) {
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, markdown);
    console.log(`Relatório de importação em ${reportPath}`);
  } else {
    console.log(markdown);
  }
  const sum = (key: "created" | "updated" | "planned" | "errors"): number =>
    Object.values(report.totals).reduce((acc, t) => acc + t[key], 0);
  console.log(
    `Importação VTEX (${report.mode}, transporte ${report.transport}): status ${report.status} | ` +
      `criados=${sum("created")} atualizados=${sum("updated")} planejados=${sum("planned")} erros=${sum("errors")}`,
  );
  return report.status === "interrompido" ? 1 : 0;
}

function readRheFile(path: string | undefined, command: string): string | null {
  if (!path || path.startsWith("--")) {
    console.error(`Informe o arquivo .rhe: ${command} loja.rhe`);
    return null;
  }
  if (!existsSync(path) || !statSync(path).isFile()) {
    console.error(`Arquivo não encontrado: ${path}`);
    return null;
  }
  return readFileSync(path, "utf8");
}

function runCompile(args: string[]): number {
  const path = args[0];
  const source = readRheFile(path, "compile");
  if (source === null || !path) return 1;
  const ir = compileRhe(source, { sourceName: path.split("/").pop() ?? "loja.rhe" });
  const out = argValue(args, "--out");
  const json = JSON.stringify(ir, null, 2) + "\n";
  if (out) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, json);
    console.log(
      `Compilado ${path} → ${out} | ${ir.rules.length} regras, ${ir.presentation.pages.length} páginas, ` +
        `${ir.presentation.sections.length} seções, ${(ir.redirects ?? []).length} redirects | IR ${ir.version} válida`,
    );
  } else {
    console.log(json);
  }
  return 0;
}

function runDecompile(args: string[]): number {
  const path = args[0];
  if (!path || path.startsWith("--") || !existsSync(path)) {
    console.error("Informe a IR JSON: decompile store-ir-v1.json [--out loja.rhe]");
    return 1;
  }
  const ir = JSON.parse(readFileSync(path, "utf8")) as StoreIrV1;
  if (ir.version !== "store-ir/v1") {
    console.error(`Arquivo não é uma Store IR v1 (version=${String(ir.version)}).`);
    return 1;
  }
  const rhe = decompileToRhe(ir);
  const out = argValue(args, "--out");
  if (out) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, rhe);
    console.log(`Descompilado ${path} → ${out} (${rhe.split("\n").length} linhas de .rhe)`);
    if (ir.data) {
      console.log("Aviso: o .rhe inclui os dados da IR (clientes/pedidos) — trate como arquivo sensível.");
    }
  } else {
    console.log(rhe);
  }
  return 0;
}

function runCheck(args: string[]): number {
  const path = args[0];
  const source = readRheFile(path, "check");
  if (source === null || !path) return 1;
  const error = checkRhe(source, { sourceName: path.split("/").pop() ?? "loja.rhe" });
  if (error) {
    console.error(`${path}: ${error.message}`);
    return 1;
  }
  console.log(`${path}: linguagem .rhe válida, compila para Store IR v1.`);
  return 0;
}

function main(): void {
  const [command, ...args] = process.argv.slice(2);
  if (command === "analyze") {
    try {
      process.exitCode = runAnalyze(args);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
    return;
  }
  if (command === "import") {
    runImport(args)
      .then((code) => {
        process.exitCode = code;
      })
      .catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      });
    return;
  }
  if (command === "compile" || command === "decompile" || command === "check") {
    try {
      process.exitCode =
        command === "compile" ? runCompile(args) : command === "decompile" ? runDecompile(args) : runCheck(args);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
    return;
  }
  if (command === "serve") {
    const port = Number(argValue(args, "--port") ?? process.env["PORT"] ?? 3333);
    startServer(port);
    return;
  }
  usage();
  process.exitCode = command ? 1 : 0;
}

main();
