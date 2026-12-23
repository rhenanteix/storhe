/**
 * Store IR v1 — extensão versionada da v0 para a fatia Laravel+Blade →
 * VTEX/FastStore.
 *
 * A v0 (types.ts) continua valendo para o diagnóstico Shopify/VTEX. A v1
 * adiciona o que a fatia vertical precisa: backend detalhado (rotas com
 * nome/controller, models com relacionamentos, tabelas/colunas), regras
 * como intenção (condição → efeito), apresentação (páginas, seções,
 * componentes classificados, tokens, conteúdo, interações, SEO), mapa de
 * IDs origem→destino e perguntas pendentes para humano.
 *
 * Todo item carrega evidência arquivo:linha e confiança 0–1. Item crítico
 * com confiança baixa vira pergunta, nunca chute silencioso.
 */

export const STORE_IR_V1_VERSION = "store-ir/v1" as const;

export interface EvidenceRef {
  /** Caminho relativo ao projeto analisado. Nunca contém conteúdo de .env. */
  file: string;
  /** Linha 1-based onde a evidência foi encontrada. */
  line: number;
  detail: string;
}

export interface HumanQuestion {
  id: string;
  topic: string;
  question: string;
  /** Por que o motor não decidiu sozinho. */
  reason: string;
  confidence: number;
  evidence: EvidenceRef[];
}

export type Dimension = "backend" | "frontend" | "dados";

export interface IrRoute {
  id: string;
  method: string;
  uri: string;
  name?: string;
  controller?: string;
  action?: string;
  area: "storefront" | "admin" | "api" | "checkout" | "account" | "unknown";
  confidence: number;
  evidence: EvidenceRef[];
}

export interface IrRelationship {
  method: string;
  type: string;
  target: string;
  evidence: EvidenceRef[];
}

export interface IrModel {
  id: string;
  name: string;
  table: string;
  tableInferred: boolean;
  fillable: string[];
  casts: Record<string, string>;
  relationships: IrRelationship[];
  confidence: number;
  evidence: EvidenceRef[];
}

export interface IrColumn {
  name: string;
  type: string;
  nullable: boolean;
  unique: boolean;
  default?: string;
  evidence: EvidenceRef[];
}

export interface IrTable {
  id: string;
  name: string;
  columns: IrColumn[];
  confidence: number;
  evidence: EvidenceRef[];
}

export interface IrCodeMethod {
  name: string;
  visibility: string;
  params: string;
  returnType?: string;
  /** View Blade retornada, quando detectável (view('home')). */
  returnsView?: string;
  signals: string[];
  evidence: EvidenceRef[];
}

export interface IrCodeUnit {
  id: string;
  name: string;
  kind: "controller" | "service";
  methods: IrCodeMethod[];
  confidence: number;
  evidence: EvidenceRef[];
}

export interface IrIntegration {
  id: string;
  name: string;
  category:
    | "payment"
    | "shipping"
    | "erp"
    | "email"
    | "analytics"
    | "search"
    | "storage"
    | "messaging"
    | "other";
  /** Só nomes de chave de config/dependência — nunca valores. */
  configKeys: string[];
  confidence: number;
  evidence: EvidenceRef[];
}

export type RuleIntentKind =
  | "discount"
  | "coupon"
  | "shipping"
  | "pricing"
  | "payment"
  | "tax"
  | "stock"
  | "loyalty"
  | "subscription"
  | "b2b"
  | "other";

export interface RuleIntent {
  id: string;
  kind: RuleIntentKind;
  title: string;
  /** Condição detectada, ex.: { type: "subtotal_gte", value: 199 }. */
  condition?: { type: string; value?: number | string; description: string };
  /** Efeito detectado, ex.: { type: "discount_percent", value: 10 }. */
  effect?: { type: string; value?: number | string; description: string };
  /** Casa sugerida no destino VTEX/FastStore. */
  vtexHome: string;
  confidence: number;
  evidence: EvidenceRef[];
}

export type PageType =
  | "home"
  | "plp"
  | "pdp"
  | "content"
  | "search"
  | "checkout"
  | "admin"
  | "account"
  | "other";

export type ComponentClass =
  | "native"
  | "generated-section"
  | "custom-component"
  | "content"
  | "discard";

export interface IrInteraction {
  kind: "form" | "filter" | "search" | "add-to-cart" | "variation" | "shipping-calculator" | "newsletter" | "navigation" | "other";
  description: string;
  action?: string;
  method?: string;
  fields: string[];
  evidence: EvidenceRef[];
}

export interface IrSection {
  id: string;
  pageId: string;
  /** Nome detectado: hero, destaques, depoimentos, faq, newsletter, filtros… */
  name: string;
  kind: string;
  classification: ComponentClass;
  rationale: string;
  headings: string[];
  texts: string[];
  includes: string[];
  interactions: IrInteraction[];
  confidence: number;
  evidence: EvidenceRef[];
}

export interface IrPage {
  id: string;
  type: PageType;
  /** Nome da view Blade (home, produtos.index, paginas.sobre…). */
  view: string;
  url?: string;
  routeName?: string;
  layout?: string;
  title?: string;
  metaDescription?: string;
  h1?: string;
  sectionIds: string[];
  classification: ComponentClass;
  rationale: string;
  confidence: number;
  evidence: EvidenceRef[];
}

export interface DesignTokens {
  colors: Record<string, string>;
  fonts: Record<string, string>;
  radii: Record<string, string>;
  spacing: Record<string, string>;
  breakpoints: number[];
  /** Variáveis CSS brutas encontradas (:root), nome → valor. */
  cssVariables: Record<string, string>;
  evidence: EvidenceRef[];
}

export interface IdMapEntry {
  sourceKind: string;
  sourceId: string;
  targetKind: string;
  /** Null até a importação real preencher; a estratégia é o contrato. */
  targetId: string | null;
  strategy: string;
}

export interface StoreIrV1 {
  version: typeof STORE_IR_V1_VERSION;
  generatedAt: string;
  source: {
    projectName: string;
    languages: string[];
    frameworks: string[];
    filesScanned: number;
    filesSkipped: number;
    warnings: string[];
    readersUsed: string[];
  };
  backend: {
    routes: IrRoute[];
    models: IrModel[];
    tables: IrTable[];
    codeUnits: IrCodeUnit[];
    integrations: IrIntegration[];
  };
  rules: RuleIntent[];
  presentation: {
    pages: IrPage[];
    sections: IrSection[];
    tokens: DesignTokens;
    interactions: IrInteraction[];
    seo: Array<{ url: string; title?: string; metaDescription?: string; pageId: string }>;
  };
  idMap: { entries: IdMapEntry[]; note: string };
  questions: HumanQuestion[];
}

export interface IrValidation {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

function checkConfidence(errors: string[], label: string, value: number): void {
  if (!(value >= 0 && value <= 1)) {
    errors.push(`${label}: confiança fora de 0–1 (${value}).`);
  }
}

function checkEvidence(errors: string[], label: string, evidence: EvidenceRef[]): void {
  if (evidence.length === 0) {
    errors.push(`${label}: sem evidência arquivo:linha.`);
    return;
  }
  for (const e of evidence) {
    if (!e.file || e.line < 1) {
      errors.push(`${label}: evidência inválida (${e.file}:${e.line}).`);
    }
    if (/(^|\/)\.env(\.|$)/.test(e.file)) {
      errors.push(`${label}: evidência aponta para arquivo .env, proibido.`);
    }
  }
}

/**
 * Validação automática da IR v1. Erro = contrato quebrado (gerador não deve
 * rodar). Aviso = item que pede revisão humana, mas não bloqueia o plano.
 */
export function validateStoreIrV1(ir: StoreIrV1): IrValidation {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (ir.version !== STORE_IR_V1_VERSION) {
    errors.push(`Versão da IR inesperada: ${String(ir.version)} (esperado ${STORE_IR_V1_VERSION}).`);
  }

  const pageIds = new Set<string>();
  const pageUrls = new Map<string, string>();
  for (const page of ir.presentation.pages) {
    if (pageIds.has(page.id)) errors.push(`Página duplicada na IR: ${page.id}.`);
    pageIds.add(page.id);
    if (page.url) {
      const other = pageUrls.get(page.url);
      if (other && other !== page.id) {
        errors.push(`URL ${page.url} reivindicada por duas páginas (${other} e ${page.id}).`);
      }
      pageUrls.set(page.url, page.id);
    }
    checkConfidence(errors, `Página ${page.id}`, page.confidence);
    checkEvidence(errors, `Página ${page.id}`, page.evidence);
    if (page.type === "home" && page.url !== "/") {
      warnings.push(`Página home com URL diferente de "/" (${page.url ?? "sem URL"}): conferir rota.`);
    }
  }

  const sectionIds = new Set<string>();
  for (const section of ir.presentation.sections) {
    if (sectionIds.has(section.id)) errors.push(`Seção duplicada na IR: ${section.id}.`);
    sectionIds.add(section.id);
    if (!pageIds.has(section.pageId)) {
      errors.push(`Seção ${section.id} referencia página inexistente ${section.pageId}.`);
    }
    checkConfidence(errors, `Seção ${section.id}`, section.confidence);
    checkEvidence(errors, `Seção ${section.id}`, section.evidence);
    if (section.confidence < 0.6) {
      warnings.push(`Seção ${section.id} com confiança baixa (${section.confidence.toFixed(2)}): revisar classificação.`);
    }
  }
  for (const page of ir.presentation.pages) {
    for (const sid of page.sectionIds) {
      if (!sectionIds.has(sid)) {
        errors.push(`Página ${page.id} lista seção inexistente ${sid}.`);
      }
    }
  }

  const routeKeys = new Set<string>();
  for (const route of ir.backend.routes) {
    const key = `${route.method} ${route.uri}`;
    if (routeKeys.has(key)) warnings.push(`Rota repetida na origem: ${key}.`);
    routeKeys.add(key);
    checkConfidence(errors, `Rota ${key}`, route.confidence);
    checkEvidence(errors, `Rota ${key}`, route.evidence);
  }

  const tableNames = new Set(ir.backend.tables.map((t) => t.name));
  for (const model of ir.backend.models) {
    checkConfidence(errors, `Model ${model.name}`, model.confidence);
    checkEvidence(errors, `Model ${model.name}`, model.evidence);
    if (!tableNames.has(model.table)) {
      warnings.push(
        `Model ${model.name} aponta para tabela "${model.table}" sem migration detectada: conferir schema real.`,
      );
    }
  }
  for (const table of ir.backend.tables) {
    if (table.columns.length === 0) {
      warnings.push(`Tabela ${table.name} sem colunas detectadas.`);
    }
    checkEvidence(errors, `Tabela ${table.name}`, table.evidence);
  }

  for (const rule of ir.rules) {
    checkConfidence(errors, `Regra ${rule.id}`, rule.confidence);
    checkEvidence(errors, `Regra ${rule.id}`, rule.evidence);
    if (rule.confidence < 0.6) {
      const hasQuestion = ir.questions.some((q) => q.topic === rule.id);
      if (!hasQuestion) {
        errors.push(`Regra ${rule.id} com confiança baixa sem pergunta para humano.`);
      }
    }
  }

  const idMapKeys = new Set<string>();
  for (const entry of ir.idMap.entries) {
    const key = `${entry.sourceKind}:${entry.sourceId}`;
    if (idMapKeys.has(key)) errors.push(`Mapa de IDs duplicado para ${key}.`);
    idMapKeys.add(key);
    if (!entry.strategy) errors.push(`Mapa de IDs ${key} sem estratégia de idempotência.`);
  }

  for (const question of ir.questions) {
    checkConfidence(errors, `Pergunta ${question.id}`, question.confidence);
    if (!question.question.trim()) errors.push(`Pergunta ${question.id} vazia.`);
  }

  return { valid: errors.length === 0, errors, warnings };
}
