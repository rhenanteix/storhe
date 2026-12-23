import { basename, resolve } from "node:path";
import { generateFastStore, renderParityReport } from "./generators/faststore";
import { readDumpFile } from "./readers/mysql-dump";
import { buildStoreIrV1 } from "./readers/registry";
import { scanProject } from "./scanner";
import {
  validateStoreIrV1,
  type IdMapEntry,
  type IrValidation,
  type StoreIrV1,
} from "./store-ir-v1";
import type { Artifact } from "./types";

export interface FastStoreSliceOptions {
  /** Caminho local de dump MySQL (.sql) para popular a IR com dados reais. */
  dumpPath?: string;
}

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
    /** Contagens de dados reais, presente só quando --dump foi usado. */
    dataCounts?: Record<string, number>;
  };
}

/**
 * Fatia vertical → VTEX/FastStore (backend Laravel e/ou vitrine Blade,
 * React/Next, Vue/Nuxt ou Angular):
 * scanner seguro → leitores plugáveis (SDK) → [dump MySQL opcional] →
 * Store IR v1 validada → gerador FastStore + plano VTEX + paridade.
 * Sem worker PHP ainda (contrato pronto para ele). A importação executável
 * fica em src/importers/vtex.ts e roda a partir da IR gerada aqui.
 */
export function runFastStoreSlice(
  projectPath: string,
  options: FastStoreSliceOptions = {},
): FastStoreSliceResult {
  const root = resolve(projectPath);
  const scan = scanProject(root);
  const storeIr = buildStoreIrV1(scan, basename(root));

  if (options.dumpPath) {
    const { data, questions } = readDumpFile(resolve(options.dumpPath));
    storeIr.data = data;
    storeIr.source.readersUsed = [...storeIr.source.readersUsed, "mysql-dump-ts"];
    const knownQuestions = new Set(storeIr.questions.map((q) => q.id));
    for (const question of questions) {
      if (!knownQuestions.has(question.id)) storeIr.questions.push(question);
    }
    storeIr.questions.sort((a, b) => a.id.localeCompare(b.id));

    // Mapa de IDs por registro: é a base da idempotência do importador.
    const recordEntries: IdMapEntry[] = [];
    const addRecords = (
      sourceKind: string,
      targetKind: string,
      records: Array<{ id: string }>,
    ): void => {
      for (const record of records) {
        recordEntries.push({
          sourceKind,
          sourceId: record.id,
          targetKind,
          targetId: null,
          strategy:
            "Importador consulta o estado/mapa antes de criar; com targetId presente, atualiza em vez de duplicar.",
        });
      }
    };
    addRecords("category", "vtex:category", data.categories);
    addRecords("product", "vtex:product", data.products);
    addRecords("sku", "vtex:sku", data.skus);
    addRecords("customer", "vtex:master-data-cl", data.customers);
    addRecords("coupon", "vtex:promotion-coupon", data.coupons);
    addRecords("order", "vtex:order-history", data.orders);
    storeIr.idMap.entries = [...storeIr.idMap.entries, ...recordEntries];
  }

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
      ...(storeIr.data ? { dataCounts: storeIr.data.counts } : {}),
    },
  };
}
