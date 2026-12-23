import { basename, resolve } from "node:path";
import { buildInventory, detectStack } from "./analyzer";
import { classify } from "./classifier";
import { generateShopify } from "./generators/shopify";
import { generateVtex } from "./generators/vtex";
import { renderReport } from "./report";
import { scanProject } from "./scanner";
import { STORE_IR_VERSION } from "./types";
import type { ClassificationKind, MigrationPlan, Target } from "./types";

export interface AnalysisResult {
  plan: MigrationPlan;
  reportMarkdown: string;
}

/**
 * Pipeline do motor de migração (como um compilador):
 *   leitor de origem (scanner+analyzer) → Store IR → classificador
 *   → gerador de destino → plano + relatório.
 */
export function analyzeProject(projectPath: string, target: Target): AnalysisResult {
  const root = resolve(projectPath);
  const scan = scanProject(root);
  const stack = detectStack(scan.files);
  const inventory = buildInventory(scan.files, stack);
  const classifications = classify(inventory, target);
  const artifacts = target === "shopify" ? generateShopify(inventory) : generateVtex(inventory);

  const byClassification: Record<ClassificationKind, number> = {
    native: 0,
    "migrate-data": 0,
    "generate-theme": 0,
    "generate-app": 0,
    "manual-rewrite": 0,
    discard: 0,
  };
  let effortMin = 0;
  let effortMax = 0;
  for (const item of classifications) {
    byClassification[item.classification] += 1;
    effortMin += item.effortHoursEstimate.min;
    effortMax += item.effortHoursEstimate.max;
  }

  const plan: MigrationPlan = {
    storeIrVersion: STORE_IR_VERSION,
    schemaVersion: "0.1",
    generatedAt: new Date().toISOString(),
    target,
    source: {
      projectName: basename(root),
      stack,
      filesScanned: scan.files.length,
      filesSkipped: scan.skipped,
      warnings: scan.warnings,
    },
    inventory,
    classifications,
    summary: {
      byClassification,
      effortHoursEstimate: { min: effortMin, max: effortMax },
      note: "Estimativa heurística determinística para triagem; não é orçamento. Revisão humana obrigatória.",
    },
    artifacts,
  };

  return { plan, reportMarkdown: renderReport(plan) };
}
