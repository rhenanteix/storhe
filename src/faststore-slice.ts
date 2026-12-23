import { basename, resolve } from "node:path";
import { generateFastStore, renderParityReport } from "./generators/faststore";
import { buildStoreIrV1 } from "./readers/registry";
import { scanProject } from "./scanner";
import { validateStoreIrV1, type IrValidation, type StoreIrV1 } from "./store-ir-v1";
import type { Artifact } from "./types";

export interface FastStoreSliceResult {
  storeIr: StoreIrV1;
  validation: IrValidation;
  artifacts: Artifact[];
  reportMarkdown: string;
  summary: {
    pages: number;
    sections: number;
    rules: number;
    routes: number;
    models: number;
    tables: number;
    artifacts: number;
    questions: number;
  };
}

/**
 * Fatia vertical Laravel + Blade → VTEX/FastStore:
 * scanner seguro → leitores plugáveis (SDK) → Store IR v1 validada →
 * gerador FastStore + plano VTEX dry-run + relatório de paridade.
 * Sem API real da VTEX e sem worker PHP ainda (contrato pronto para ele).
 */
export function runFastStoreSlice(projectPath: string): FastStoreSliceResult {
  const root = resolve(projectPath);
  const scan = scanProject(root);
  const storeIr = buildStoreIrV1(scan, basename(root));
  const validation = validateStoreIrV1(storeIr);
  if (!validation.valid) {
    throw new Error(
      `Store IR v1 inválida, gerador não rodou:\n- ${validation.errors.join("\n- ")}`,
    );
  }
  const artifacts = generateFastStore(storeIr);
  return {
    storeIr,
    validation,
    artifacts,
    reportMarkdown: renderParityReport(storeIr),
    summary: {
      pages: storeIr.presentation.pages.length,
      sections: storeIr.presentation.sections.length,
      rules: storeIr.rules.length,
      routes: storeIr.backend.routes.length,
      models: storeIr.backend.models.length,
      tables: storeIr.backend.tables.length,
      artifacts: artifacts.length,
      questions: storeIr.questions.length,
    },
  };
}
