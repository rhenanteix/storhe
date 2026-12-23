import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { analyzeProject } from "./analyze";
import { runFastStoreSlice } from "./faststore-slice";
import { startServer } from "./server";
import type { Target } from "./types";

/**
 * CLI do motor de migração.
 *   analyze <pasta> --target shopify|vtex|faststore [--out pasta]
 *   serve [--port 3333]
 *
 * --target faststore roda a fatia vertical Laravel+Blade → VTEX/FastStore
 * (Store IR v1 + seções/páginas TSX + plano VTEX dry-run + paridade).
 */

function usage(): void {
  console.log(
    [
      "Uso:",
      "  node dist/src/cli.js analyze <pasta-do-projeto> --target shopify|vtex|faststore [--out pasta-de-saida]",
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

  if (target === "faststore") {
    const result = runFastStoreSlice(projectPath);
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
    console.log(
      `Resumo ${result.storeIr.source.projectName} → faststore: ` +
        `${s.pages} páginas, ${s.sections} seções, ${s.rules} regras, ${s.routes} rotas, ` +
        `${s.models} models, ${s.tables} tabelas, ${s.artifacts} artefatos, ` +
        `${s.questions} perguntas para humano | IR ${result.storeIr.version} válida, plano VTEX em dry-run (sem chamada real)`,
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

function main(): void {
  const [command, ...args] = process.argv.slice(2);
  if (command === "analyze") {
    process.exitCode = runAnalyze(args);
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
