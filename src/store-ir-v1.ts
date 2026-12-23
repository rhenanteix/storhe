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
  /**
   * Extensão compatível (leitores React): true quando o componente de origem
   * já é React e pode ser reaproveitado/adaptado no FastStore em vez de
   * recriado do zero a partir da especificação. Ausente = sem reaproveitamento
   * direto (Blade/Vue/Angular regeneram a partir da especificação).
   */
  candidateReuse?: boolean;
  /** Por que é (ou não) candidato a reaproveitamento, em pt-BR. */
  reuseNote?: string;
  confidence: number;
  evidence: EvidenceRef[];
}

export interface IrPage {
  id: string;
  type: PageType;
  /**
   * Identificador da página na origem: view Blade (produtos.index), rota
   * Next/Nuxt (produtos/[slug]) ou componente Angular (ProdutoDetalhe).
   */
  view: string;
  url?: string;
  routeName?: string;
  layout?: string;
  title?: string;
  metaDescription?: string;
  h1?: string;
  sectionIds: string[];
  /** Eventos de analytics detectados na página (gtag/fbq/dataLayer/track). */
  analyticsEvents?: string[];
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

/**
 * Dados reais lidos do dump do banco (dimensão "dados").
 * Minimização: colunas sensíveis (senha/hash/token) são descartadas na
 * leitura e nunca entram aqui. E-mail/documento de cliente existem porque a
 * importação precisa deles — relatórios e logs sempre mascaram, e o JSON da
 * IR com dados deve ser tratado como arquivo sensível (não commitar).
 */
export interface IrDataMapping {
  entity: string;
  table: string;
  /** campo da IR → coluna de origem */
  columns: Record<string, string>;
  confidence: number;
  evidence: EvidenceRef[];
}

export interface IrCategory {
  id: string;
  name: string;
  slug?: string;
  parentId?: string;
  confidence: number;
  evidence: EvidenceRef[];
}

export interface IrProduct {
  id: string;
  name: string;
  slug?: string;
  description?: string;
  categoryId?: string;
  price: number;
  pricePromo?: number;
  stock: number;
  image?: string;
  confidence: number;
  evidence: EvidenceRef[];
}

export interface IrSku {
  id: string;
  productId: string;
  name: string;
  refId?: string;
  price?: number;
  stock?: number;
  /** true quando sintetizado (produto sem tabela de variações). */
  synthesized: boolean;
  confidence: number;
  evidence: EvidenceRef[];
}

export interface IrCustomer {
  id: string;
  name: string;
  email: string;
  document?: string;
  phone?: string;
  confidence: number;
  evidence: EvidenceRef[];
}

export interface IrCoupon {
  id: string;
  code: string;
  percent?: number;
  amount?: number;
  expiresAt?: string;
  confidence: number;
  evidence: EvidenceRef[];
}

export interface IrOrderItem {
  id: string;
  orderId: string;
  productId?: string;
  skuId?: string;
  name?: string;
  quantity: number;
  unitPrice: number;
}

export interface IrOrder {
  id: string;
  customerId?: string;
  status: string;
  total: number;
  discount: number;
  shipping: number;
  createdAt?: string;
  items: IrOrderItem[];
  confidence: number;
  evidence: EvidenceRef[];
}

export interface IrData {
  source: {
    /** Só o nome do arquivo do dump, nunca caminho absoluto. */
    file: string;
    tablesFound: number;
    rowsRead: number;
    /** Colunas sensíveis descartadas (tabela.coluna, sem valores). */
    droppedSensitiveColumns: string[];
  };
  mappings: IrDataMapping[];
  categories: IrCategory[];
  products: IrProduct[];
  skus: IrSku[];
  customers: IrCustomer[];
  coupons: IrCoupon[];
  orders: IrOrder[];
  counts: Record<string, number>;
  warnings: string[];
}

export interface IdMapEntry {
  sourceKind: string;
  sourceId: string;
  targetKind: string;
  /** Null até a importação real preencher; a estratégia é o contrato. */
  targetId: string | null;
  strategy: string;
}

/** Identidade declarada da loja (linguagem .rhe: bloco `store`). */
export interface IrStore {
  name: string;
  currency: string;
  locale: string;
}

/** Redirect declarado (linguagem .rhe: `redirect "/a" -> "/b" 301`). */
export interface IrRedirect {
  from: string;
  to: string;
  status: number;
  note?: string;
}

export interface StoreIrV1 {
  version: typeof STORE_IR_V1_VERSION;
  generatedAt: string;
  /** Presente quando declarado na linguagem .rhe; leitores não o preenchem. */
  store?: IrStore;
  /** Redirects declarados por humano; geradores mesclam com os heurísticos. */
  redirects?: IrRedirect[];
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
  /** Presente quando um dump foi lido (--dump). Ausente no diagnóstico só de código. */
  data?: IrData;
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

  if (ir.data) {
    const data = ir.data;
    const checkRecords = (
      label: string,
      records: Array<{ id: string; confidence: number; evidence: EvidenceRef[] }>,
    ): void => {
      const seen = new Set<string>();
      for (const record of records) {
        if (seen.has(record.id)) errors.push(`Dados: ${label} duplicado id=${record.id}.`);
        seen.add(record.id);
        checkConfidence(errors, `Dados ${label} ${record.id}`, record.confidence);
        checkEvidence(errors, `Dados ${label} ${record.id}`, record.evidence);
      }
    };
    checkRecords("categoria", data.categories);
    checkRecords("produto", data.products);
    checkRecords("sku", data.skus);
    checkRecords("cliente", data.customers);
    checkRecords("cupom", data.coupons);
    checkRecords("pedido", data.orders);

    const productIds = new Set(data.products.map((p) => p.id));
    const categoryIds = new Set(data.categories.map((c) => c.id));
    const customerIds = new Set(data.customers.map((c) => c.id));
    for (const product of data.products) {
      if (product.categoryId && !categoryIds.has(product.categoryId)) {
        warnings.push(`Produto ${product.id} aponta para categoria inexistente ${product.categoryId}.`);
      }
      if (!(product.price >= 0)) errors.push(`Produto ${product.id} com preço inválido (${product.price}).`);
    }
    for (const sku of data.skus) {
      if (!productIds.has(sku.productId)) {
        errors.push(`SKU ${sku.id} referencia produto inexistente ${sku.productId}.`);
      }
    }
    for (const order of data.orders) {
      if (order.customerId && !customerIds.has(order.customerId)) {
        warnings.push(`Pedido ${order.id} aponta para cliente inexistente ${order.customerId}.`);
      }
    }
    // Senha/hash/token nunca pode ter entrado na IR, nem por acidente.
    const sensitiveKey = /senha|password|passwd|hash|token|secret/i;
    const scanKeys = (label: string, value: unknown): void => {
      if (Array.isArray(value)) {
        value.forEach((item) => scanKeys(label, item));
      } else if (typeof value === "object" && value !== null) {
        for (const [key, inner] of Object.entries(value)) {
          if (sensitiveKey.test(key) && key !== "droppedSensitiveColumns") {
            errors.push(`Dados: chave sensível "${key}" presente em ${label}, proibido.`);
          }
          scanKeys(label, inner);
        }
      }
    };
    scanKeys("data", data);
  }

  if (ir.store) {
    if (!ir.store.name.trim()) errors.push("Loja declarada sem nome.");
    if (!/^[A-Z]{3}$/.test(ir.store.currency)) {
      errors.push(`Moeda da loja inválida: ${ir.store.currency} (esperado código ISO de 3 letras, ex.: BRL).`);
    }
    if (!/^[a-z]{2}-[A-Z]{2}$/.test(ir.store.locale)) {
      errors.push(`Locale da loja inválido: ${ir.store.locale} (esperado ex.: pt-BR).`);
    }
  }
  const redirectFroms = new Set<string>();
  for (const redirect of ir.redirects ?? []) {
    if (!redirect.from.startsWith("/") || !redirect.to.startsWith("/")) {
      errors.push(`Redirect deve usar caminhos absolutos: ${redirect.from} -> ${redirect.to}.`);
    }
    if (redirect.from === redirect.to) {
      errors.push(`Redirect para si mesmo: ${redirect.from}.`);
    }
    if (redirectFroms.has(redirect.from)) {
      errors.push(`Redirect duplicado para ${redirect.from}.`);
    }
    redirectFroms.add(redirect.from);
    if (![301, 302, 307, 308].includes(redirect.status)) {
      errors.push(`Status de redirect inválido: ${redirect.status} (use 301, 302, 307 ou 308).`);
    }
  }

  for (const question of ir.questions) {
    checkConfidence(errors, `Pergunta ${question.id}`, question.confidence);
    if (!question.question.trim()) errors.push(`Pergunta ${question.id} vazia.`);
  }

  return { valid: errors.length === 0, errors, warnings };
}
