/**
 * Store IR (Intermediate Representation) — o modelo canônico da loja.
 *
 * Isto NÃO é um CMS e NÃO é uma nova linguagem de programação pública.
 * É um motor de migração, parecido com um compilador/tradutor:
 *
 *   leitores de origem → Store IR versionada → geradores de destino
 *
 * A Store IR é a especificação interna que descreve a loja independente de
 * plataforma (produtos, variantes, páginas, regras, integrações, URLs).
 * Quem opera a loja no dia a dia é o CMS/plataforma de destino
 * (Shopify/VTEX/Woo); nosso motor só lê, traduz, gera e valida a mudança.
 *
 * Toda origem (Laravel, JS/TS, depois Woo/Nuvemshop/Magento) é lida por um
 * analyzer e convertida para a Store IR. Todo destino (Shopify, VTEX) lê
 * apenas a Store IR. É isso que evita um conversor para cada par
 * origem→destino: cada plataforma nova precisa só de um analyzer OU de um
 * generator, nunca dos dois lados de todas as outras.
 */

export const STORE_IR_VERSION = "store-ir/v0" as const;

export type Target = "shopify" | "vtex";

export type ClassificationKind =
  | "native" // destino já tem pronto: só configurar
  | "migrate-data" // dado que precisa ser importado
  | "generate-theme" // vitrine a recriar no tema do destino
  | "generate-app" // regra/integração que vira app ou função no destino
  | "manual-rewrite" // sem caminho automático confiável: dev reescreve
  | "discard"; // código que morre na migração (carrinho/checkout/admin próprios)

export interface Evidence {
  /** Caminho relativo ao projeto analisado. Nunca contém conteúdo de .env. */
  file: string;
  detail: string;
}

export interface StackInfo {
  languages: string[];
  frameworks: string[];
  phpVersion?: string;
  nodeVersion?: string;
  /** Nomes de dependências (nunca valores de configuração). */
  dependencies: string[];
}

export type EntityKind =
  | "product"
  | "category"
  | "customer"
  | "order"
  | "coupon"
  | "cart"
  | "payment"
  | "shipment"
  | "review"
  | "page"
  | "unknown";

export interface Entity {
  name: string;
  kind: EntityKind;
  table?: string;
  fields: string[];
  evidence: Evidence[];
}

export interface RouteInfo {
  method: string;
  path: string;
  area: "storefront" | "admin" | "api" | "checkout" | "account" | "unknown";
  evidence: Evidence[];
}

export interface ViewInfo {
  name: string;
  technology: "blade" | "react" | "vue" | "other";
  area: RouteInfo["area"];
  evidence: Evidence[];
}

export type RuleKind =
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

export interface BusinessRule {
  kind: RuleKind;
  /** Termos encontrados no código que sustentam a detecção. */
  signals: string[];
  evidence: Evidence[];
}

export interface Integration {
  name: string;
  category: "payment" | "shipping" | "erp" | "email" | "analytics" | "search" | "storage" | "messaging" | "other";
  evidence: Evidence[];
}

export interface CodeUnit {
  name: string;
  kind: "controller" | "service";
  evidence: Evidence[];
}

export interface Inventory {
  entities: Entity[];
  routes: RouteInfo[];
  views: ViewInfo[];
  rules: BusinessRule[];
  integrations: Integration[];
  codeUnits: CodeUnit[];
}

export interface Classification {
  id: string;
  category: "entity" | "route" | "view" | "rule" | "integration" | "code";
  name: string;
  classification: ClassificationKind;
  /** 0 a 1. Heurístico e determinístico nesta v0 (sem LLM). */
  confidence: number;
  /** Estimativa heurística de esforço humano de revisão/implementação. */
  effortHoursEstimate: { min: number; max: number };
  rationale: string;
  evidence: Evidence[];
}

export interface Artifact {
  filename: string;
  contentType: string;
  description: string;
  content: string;
}

export interface MigrationPlan {
  /** Versão da Store IR usada neste plano (ex.: "store-ir/v0"). */
  storeIrVersion: typeof STORE_IR_VERSION;
  schemaVersion: "0.1";
  generatedAt: string;
  target: Target;
  source: {
    /** Apenas o nome da pasta, sem caminho absoluto da máquina do cliente. */
    projectName: string;
    stack: StackInfo;
    filesScanned: number;
    filesSkipped: number;
    warnings: string[];
  };
  inventory: Inventory;
  classifications: Classification[];
  summary: {
    byClassification: Record<ClassificationKind, number>;
    effortHoursEstimate: { min: number; max: number };
    note: string;
  };
  artifacts: Artifact[];
}
