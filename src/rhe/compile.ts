/**
 * Compilador .rhe → Store IR v1: checagem semântica/tipos com erros em
 * pt-BR (linha:coluna + trecho) e geração da IR validada pelo contrato
 * existente (validateStoreIrV1). Declarativo por desenho: condições são
 * expressões tipadas sobre campos conhecidos, sem loops nem funções.
 */
import {
  STORE_IR_V1_VERSION,
  validateStoreIrV1,
  type ComponentClass,
  type DesignTokens,
  type EvidenceRef,
  type HumanQuestion,
  type IdMapEntry,
  type IrCodeUnit,
  type IrData,
  type IrIntegration,
  type IrInteraction,
  type IrModel,
  type IrPage,
  type IrRedirect,
  type IrRoute,
  type IrSection,
  type IrTable,
  type PageType,
  type RuleIntent,
  type RuleIntentKind,
  type StoreIrV1,
} from "../store-ir-v1";
import { RheError, exprToString, parseRhe, type RheExpr, type RheStmt, type RheValue, type SourcePos } from "./parser";

export interface CompileOptions {
  /** Nome do arquivo .rhe usado como evidência do que foi declarado nele. */
  sourceName?: string;
}

const COMPONENT_CLASSES: ComponentClass[] = [
  "native",
  "generated-section",
  "custom-component",
  "content",
  "discard",
];
const PAGE_TYPES: PageType[] = ["home", "plp", "pdp", "content", "search", "checkout", "admin", "account", "other"];
const RULE_KINDS: RuleIntentKind[] = [
  "discount", "coupon", "shipping", "pricing", "payment", "tax", "stock",
  "loyalty", "subscription", "b2b", "other",
];
const INTEGRATION_CATEGORIES: IrIntegration["category"][] = [
  "payment", "shipping", "erp", "email", "analytics", "search", "storage", "messaging", "other",
];
const INTERACTION_KINDS: IrInteraction["kind"][] = [
  "form", "filter", "search", "add-to-cart", "variation", "shipping-calculator",
  "newsletter", "navigation", "other",
];
const ROUTE_AREAS: IrRoute["area"][] = ["storefront", "admin", "api", "checkout", "account", "unknown"];

/** Campos que uma condição pode ler, com o tipo de cada um. */
export const CONDITION_FIELDS: Record<string, "money" | "number" | "string" | "boolean"> = {
  "cart.subtotal": "money",
  "cart.total": "money",
  "cart.items": "number",
  "cart.coupon": "string",
  "coupon.code": "string",
  "coupon.applied": "boolean",
  "order.total": "money",
  "order.items": "number",
  "customer.group": "string",
  "customer.loggedIn": "boolean",
  "product.category": "string",
  "product.price": "money",
  "product.stock": "number",
  "shipping.cep": "string",
  "shipping.weight": "number",
  "checkout.method": "string",
  "payment.method": "string",
};

class Ctx {
  constructor(
    readonly source: string,
    readonly sourceName: string,
  ) {}

  error(message: string, pos: SourcePos): never {
    throw new RheError(message, this.source, pos);
  }
}

type Attrs = Map<string, RheStmt[]>;

function collectAttrs(ctx: Ctx, stmt: RheStmt, allowed: string[], label: string): Attrs {
  const attrs: Attrs = new Map();
  for (const child of stmt.body ?? []) {
    if (!allowed.includes(child.key)) {
      ctx.error(
        `Atributo "${child.key}" não existe em ${label}. Válidos: ${allowed.join(", ")}`,
        child.pos,
      );
    }
    const list = attrs.get(child.key) ?? [];
    list.push(child);
    attrs.set(child.key, list);
  }
  return attrs;
}

function one(ctx: Ctx, attrs: Attrs, key: string, label: string): RheStmt | undefined {
  const list = attrs.get(key);
  if (!list || list.length === 0) return undefined;
  if (list.length > 1) ctx.error(`Atributo "${key}" repetido em ${label}`, (list[1] as RheStmt).pos);
  return list[0];
}

function describeValue(value: RheValue): string {
  switch (value.kind) {
    case "string": return `texto "${value.value}"`;
    case "number": return `número ${value.value}${value.percent ? "%" : ""}`;
    case "boolean": return value.value ? "true" : "false";
    case "ident": return `identificador ${value.value}`;
    case "null": return "null";
    case "list": return "lista [...]";
  }
}

function singleValue(ctx: Ctx, stmt: RheStmt, label: string): RheValue {
  if (stmt.body) ctx.error(`"${stmt.key}" em ${label} é atributo, não bloco`, stmt.pos);
  if (stmt.values.length !== 1) {
    ctx.error(`"${stmt.key}" em ${label} espera exatamente um valor, recebeu ${stmt.values.length}`, stmt.pos);
  }
  return stmt.values[0] as RheValue;
}

function strAttr(ctx: Ctx, attrs: Attrs, key: string, label: string): string | undefined {
  const stmt = one(ctx, attrs, key, label);
  if (!stmt) return undefined;
  const value = singleValue(ctx, stmt, label);
  if (value.kind !== "string" && value.kind !== "ident") {
    ctx.error(`"${key}" em ${label} espera texto, recebeu ${describeValue(value)}`, value.pos);
  }
  return value.value;
}

function numAttr(ctx: Ctx, attrs: Attrs, key: string, label: string): number | undefined {
  const stmt = one(ctx, attrs, key, label);
  if (!stmt) return undefined;
  const value = singleValue(ctx, stmt, label);
  if (value.kind !== "number" || value.percent) {
    ctx.error(`"${key}" em ${label} espera número, recebeu ${describeValue(value)}`, value.pos);
  }
  return value.value;
}

function boolAttr(ctx: Ctx, attrs: Attrs, key: string, label: string): boolean | undefined {
  const stmt = one(ctx, attrs, key, label);
  if (!stmt) return undefined;
  const value = singleValue(ctx, stmt, label);
  if (value.kind !== "boolean") {
    ctx.error(`"${key}" em ${label} espera true ou false, recebeu ${describeValue(value)}`, value.pos);
  }
  return value.value;
}

function listAttr(ctx: Ctx, attrs: Attrs, key: string, label: string): string[] | undefined {
  const stmt = one(ctx, attrs, key, label);
  if (!stmt) return undefined;
  const value = singleValue(ctx, stmt, label);
  if (value.kind !== "list") {
    ctx.error(`"${key}" em ${label} espera lista [...], recebeu ${describeValue(value)}`, value.pos);
  }
  return value.items.map((item) => {
    if (item.kind !== "string" && item.kind !== "ident") {
      ctx.error(`"${key}" em ${label} espera lista de textos, recebeu ${describeValue(item)}`, item.pos);
    }
    return item.value;
  });
}

function enumAttr<T extends string>(
  ctx: Ctx,
  attrs: Attrs,
  key: string,
  label: string,
  valid: readonly T[],
): T | undefined {
  const value = strAttr(ctx, attrs, key, label);
  if (value === undefined) return undefined;
  if (!valid.includes(value as T)) {
    const stmt = one(ctx, attrs, key, label) as RheStmt;
    ctx.error(`"${key}" inválido em ${label}: "${value}". Válidos: ${valid.join(", ")}`, stmt.pos);
  }
  return value as T;
}

function evidenceOf(ctx: Ctx, attrs: Attrs, decl: RheStmt, label: string): EvidenceRef[] {
  const stmts = attrs.get("evidence") ?? [];
  if (stmts.length === 0) {
    return [{ file: ctx.sourceName, line: decl.pos.line, detail: "Declarado na linguagem .rhe" }];
  }
  return stmts.map((stmt) => {
    const [ref, detail] = stmt.values;
    if (!ref || ref.kind !== "string") {
      ctx.error(`evidence em ${label} deve ser: evidence "arquivo:linha" "detalhe"`, stmt.pos);
    }
    const match = /^(.+):([0-9]+)$/.exec(ref.value);
    if (!match) {
      ctx.error(`evidence em ${label} deve ter formato "arquivo:linha", recebido "${ref.value}"`, ref.pos);
    }
    if (detail && detail.kind !== "string") {
      ctx.error(`Detalhe da evidence em ${label} deve ser texto entre aspas`, detail.pos);
    }
    return {
      file: match[1] as string,
      line: Number(match[2]),
      detail: detail?.kind === "string" ? detail.value : "Evidência declarada na linguagem .rhe",
    };
  });
}

function confidenceOf(ctx: Ctx, attrs: Attrs, label: string): number {
  const value = numAttr(ctx, attrs, "confidence", label);
  if (value === undefined) return 1;
  if (value < 0 || value > 1) {
    const stmt = one(ctx, attrs, "confidence", label) as RheStmt;
    ctx.error(`confidence em ${label} deve estar entre 0 e 1, recebido ${value}`, stmt.pos);
  }
  return value;
}

function slug(name: string): string {
  return name.replace(/_/g, "-").toLowerCase();
}

function humanize(name: string): string {
  const text = name.replace(/[-_]+/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function requireName(ctx: Ctx, stmt: RheStmt, label: string): string {
  if (!stmt.name) ctx.error(`Bloco ${label} precisa de nome, ex.: ${stmt.key} meu_nome { ... }`, stmt.pos);
  return stmt.name;
}

// ------------------------------------------------------------ condições

function checkExpr(ctx: Ctx, expr: RheExpr): void {
  switch (expr.kind) {
    case "or":
    case "and":
      checkExpr(ctx, expr.left);
      checkExpr(ctx, expr.right);
      return;
    case "not":
      checkExpr(ctx, expr.expr);
      return;
    case "field": {
      const type = CONDITION_FIELDS[expr.field];
      if (!type) {
        ctx.error(
          `Campo desconhecido na condição: "${expr.field}". Campos válidos: ${Object.keys(CONDITION_FIELDS).join(", ")}`,
          expr.pos,
        );
      }
      if (type !== "boolean") {
        ctx.error(`Campo "${expr.field}" é ${type} e precisa de comparação, ex.: ${expr.field} >= 100`, expr.pos);
      }
      return;
    }
    case "compare": {
      const type = CONDITION_FIELDS[expr.field];
      if (!type) {
        ctx.error(
          `Campo desconhecido na condição: "${expr.field}". Campos válidos: ${Object.keys(CONDITION_FIELDS).join(", ")}`,
          expr.pos,
        );
      }
      const value = expr.value;
      if (type === "money" || type === "number") {
        if (value.kind !== "number" || value.percent) {
          ctx.error(
            `Campo "${expr.field}" (${type === "money" ? "valor em dinheiro" : "número"}) deve ser comparado com número, recebeu ${describeValue(value)}`,
            value.pos,
          );
        }
      } else if (type === "string") {
        if (expr.op !== "==" && expr.op !== "!=") {
          ctx.error(`Campo de texto "${expr.field}" só aceita == ou !=, não "${expr.op}"`, expr.pos);
        }
        if (value.kind !== "string") {
          ctx.error(`Campo "${expr.field}" deve ser comparado com texto entre aspas, recebeu ${describeValue(value)}`, value.pos);
        }
      } else if (type === "boolean") {
        if (value.kind !== "boolean") {
          ctx.error(`Campo "${expr.field}" deve ser comparado com true ou false, recebeu ${describeValue(value)}`, value.pos);
        }
      }
      return;
    }
  }
}

function compileCondition(
  ctx: Ctx,
  attrs: Attrs,
  label: string,
): RuleIntent["condition"] {
  const when = one(ctx, attrs, "when", label);
  const typeOverride = strAttr(ctx, attrs, "condition-type", label);
  const description = strAttr(ctx, attrs, "condition", label);
  if (when && typeOverride) {
    ctx.error(`Regra ${label} tem when e condition-type ao mesmo tempo; use um dos dois`, when.pos);
  }
  if (when?.expr) {
    checkExpr(ctx, when.expr);
    const expr = when.expr;
    if (
      expr.kind === "compare" &&
      expr.field === "cart.subtotal" &&
      expr.op === ">=" &&
      expr.value.kind === "number"
    ) {
      return {
        type: "subtotal_gte",
        value: expr.value.value,
        description: description ?? `Subtotal maior ou igual a R$ ${expr.value.value}`,
      };
    }
    const text = exprToString(expr);
    return { type: "expression", value: text, description: description ?? `Condição: ${text}` };
  }
  if (typeOverride) {
    const valueStmt = one(ctx, attrs, "condition-value", label);
    let value: number | string | undefined;
    if (valueStmt) {
      const v = singleValue(ctx, valueStmt, label);
      if (v.kind === "number" || v.kind === "string") value = v.value;
      else ctx.error(`condition-value em ${label} espera número ou texto`, v.pos);
    }
    return {
      type: typeOverride,
      ...(value !== undefined ? { value } : {}),
      description: description ?? humanize(typeOverride),
    };
  }
  return undefined;
}

function compileEffect(ctx: Ctx, attrs: Attrs, label: string): RuleIntent["effect"] {
  const then = one(ctx, attrs, "then", label);
  const typeOverride = strAttr(ctx, attrs, "effect-type", label);
  const description = strAttr(ctx, attrs, "effect", label);
  if (then && typeOverride) {
    ctx.error(`Regra ${label} tem then e effect-type ao mesmo tempo; use um dos dois`, then.pos);
  }
  if (typeOverride) {
    const valueStmt = one(ctx, attrs, "effect-value", label);
    let value: number | string | undefined;
    if (valueStmt) {
      const v = singleValue(ctx, valueStmt, label);
      if (v.kind === "number" || v.kind === "string") value = v.value;
      else ctx.error(`effect-value em ${label} espera número ou texto`, v.pos);
    }
    return {
      type: typeOverride,
      ...(value !== undefined ? { value } : {}),
      description: description ?? humanize(typeOverride),
    };
  }
  if (!then) return undefined;
  const values = then.values.filter((v) => !(v.kind === "ident" && v.value === "="));
  const head = values[0];
  if (!head || head.kind !== "ident") {
    ctx.error(
      `then em ${label} deve ser um efeito, ex.: then shipping = 0, then discount 10%, then points 1 per 10.00`,
      then.pos,
    );
  }
  const rest = values.slice(1);
  const numberAt = (index: number, what: string): RheValue & { kind: "number" } => {
    const v = rest[index];
    if (!v || v.kind !== "number") {
      ctx.error(`then ${head.value} em ${label} espera ${what}`, v?.pos ?? then.pos);
    }
    return v;
  };
  switch (head.value) {
    case "shipping": {
      const amount = numberAt(0, "o valor do frete, ex.: then shipping = 0");
      return amount.value === 0
        ? { type: "free_shipping", value: 0, description: description ?? "Frete zerado" }
        : { type: "shipping_price", value: amount.value, description: description ?? `Frete de R$ ${amount.value}` };
    }
    case "discount": {
      const first = rest[0];
      if (first?.kind === "number" && first.percent) {
        return { type: "discount_percent", value: first.value, description: description ?? `${first.value}% de desconto sobre o subtotal` };
      }
      if (first?.kind === "ident" && (first.value === "percent" || first.value === "amount")) {
        const amount = numberAt(1, `o valor após ${first.value}`);
        return first.value === "percent"
          ? { type: "discount_percent", value: amount.value, description: description ?? `${amount.value}% de desconto sobre o subtotal` }
          : { type: "discount_amount", value: amount.value, description: description ?? `R$ ${amount.value} de desconto` };
      }
      ctx.error(`then discount em ${label} deve ser "then discount 10%", "then discount percent 10" ou "then discount amount 50.00"`, then.pos);
      break;
    }
    case "cashback": {
      const amount = numberAt(0, "o percentual, ex.: then cashback 5%");
      if (!amount.percent) ctx.error(`then cashback em ${label} espera percentual, ex.: then cashback 5%`, amount.pos);
      return { type: "cashback_percent", value: amount.value, description: description ?? `${amount.value}% do total volta como crédito/pontos` };
    }
    case "points": {
      const points = numberAt(0, "a quantidade de pontos, ex.: then points 1 per 10.00");
      const per = rest[1];
      if (!per || per.kind !== "ident" || per.value !== "per") {
        ctx.error(`then points em ${label} deve ser: then points 1 per 10.00`, then.pos);
      }
      const amount = numberAt(2, "o valor por ponto, ex.: then points 1 per 10.00");
      if (points.value <= 0 || amount.value <= 0) {
        ctx.error(`then points em ${label} precisa de valores positivos`, then.pos);
      }
      return {
        type: "points_per_amount",
        value: amount.value / points.value,
        description: description ?? `${points.value} ponto(s) por R$ ${amount.value} (arredonda para baixo)`,
      };
    }
    case "payment": {
      const methods: string[] = [];
      for (const v of rest) {
        if (v.kind === "list") {
          for (const item of v.items) {
            if (item.kind === "ident" || item.kind === "string") methods.push(item.value);
          }
        } else if (v.kind === "ident" || v.kind === "string") {
          methods.push(v.value);
        }
      }
      if (methods.length === 0) {
        ctx.error(`then payment em ${label} espera os meios, ex.: then payment [pix, boleto, cartao]`, then.pos);
      }
      return {
        type: "payment_methods",
        value: methods.join(","),
        description: description ?? `Aceita ${methods.join(", ")} via gateway`,
      };
    }
    default:
      ctx.error(
        `Efeito desconhecido em ${label}: "then ${head.value}". Válidos: shipping, discount, cashback, points, payment (ou effect-type para efeito customizado)`,
        head.pos,
      );
  }
  return undefined;
}

// ------------------------------------------------------------ entidades

const COMMON = ["id", "confidence", "evidence"];

function compileRule(ctx: Ctx, stmt: RheStmt): RuleIntent {
  const name = requireName(ctx, stmt, "rule");
  const label = `regra ${name}`;
  const attrs = collectAttrs(ctx, stmt, [
    ...COMMON, "kind", "title", "vtex", "when", "then",
    "condition-type", "condition-value", "condition",
    "effect-type", "effect-value", "effect",
  ], label);
  const condition = compileCondition(ctx, attrs, label);
  const effect = compileEffect(ctx, attrs, label);
  return {
    id: strAttr(ctx, attrs, "id", label) ?? `rule:${slug(name)}`,
    kind: enumAttr(ctx, attrs, "kind", label, RULE_KINDS) ?? "other",
    title: strAttr(ctx, attrs, "title", label) ?? humanize(name),
    ...(condition ? { condition } : {}),
    ...(effect ? { effect } : {}),
    vtexHome: strAttr(ctx, attrs, "vtex", label) ?? "A definir na migração (revisar destino na plataforma)",
    confidence: confidenceOf(ctx, attrs, label),
    evidence: evidenceOf(ctx, attrs, stmt, label),
  };
}

function compileInteraction(ctx: Ctx, stmt: RheStmt): IrInteraction {
  const name = requireName(ctx, stmt, "interaction");
  const label = `interação ${name}`;
  if (!INTERACTION_KINDS.includes(name as IrInteraction["kind"])) {
    ctx.error(`Tipo de interação inválido: "${name}". Válidos: ${INTERACTION_KINDS.join(", ")}`, stmt.pos);
  }
  const attrs = collectAttrs(ctx, stmt, ["description", "action", "method", "fields", "evidence"], label);
  const action = strAttr(ctx, attrs, "action", label);
  const method = strAttr(ctx, attrs, "method", label);
  return {
    kind: name as IrInteraction["kind"],
    description: strAttr(ctx, attrs, "description", label) ?? humanize(name),
    ...(action ? { action } : {}),
    ...(method ? { method } : {}),
    fields: listAttr(ctx, attrs, "fields", label) ?? [],
    evidence: evidenceOf(ctx, attrs, stmt, label),
  };
}

function compileSection(ctx: Ctx, stmt: RheStmt, pageId: string): IrSection {
  const name = requireName(ctx, stmt, "section");
  const label = `seção ${name}`;
  const attrs = collectAttrs(ctx, stmt, [
    ...COMMON, "name", "kind", "class", "semantic-kind", "rationale", "headings", "texts",
    "includes", "reuse", "reuse-note", "interaction",
  ], label);
  const kindAttr = strAttr(ctx, attrs, "kind", label);
  const classAttr = enumAttr(ctx, attrs, "class", label, COMPONENT_CLASSES);
  let classification: ComponentClass = classAttr ?? "generated-section";
  let kind = strAttr(ctx, attrs, "semantic-kind", label) ?? name;
  if (kindAttr) {
    if (COMPONENT_CLASSES.includes(kindAttr as ComponentClass)) {
      if (classAttr && classAttr !== kindAttr) {
        ctx.error(`Seção ${name} tem kind "${kindAttr}" e class "${classAttr}" conflitantes`, stmt.pos);
      }
      classification = kindAttr as ComponentClass;
    } else {
      kind = kindAttr;
    }
  }
  const reuse = boolAttr(ctx, attrs, "reuse", label);
  const reuseNote = strAttr(ctx, attrs, "reuse-note", label);
  return {
    id: strAttr(ctx, attrs, "id", label) ?? `section:${pageId.replace(/^page:/, "")}:${slug(name)}`,
    pageId,
    name: strAttr(ctx, attrs, "name", label) ?? name,
    kind,
    classification,
    rationale: strAttr(ctx, attrs, "rationale", label) ?? "Seção declarada na linguagem .rhe.",
    headings: listAttr(ctx, attrs, "headings", label) ?? [],
    texts: listAttr(ctx, attrs, "texts", label) ?? [],
    includes: listAttr(ctx, attrs, "includes", label) ?? [],
    interactions: (attrs.get("interaction") ?? []).map((s) => compileInteraction(ctx, s)),
    ...(reuse !== undefined ? { candidateReuse: reuse } : {}),
    ...(reuseNote ? { reuseNote } : {}),
    confidence: confidenceOf(ctx, attrs, label),
    evidence: evidenceOf(ctx, attrs, stmt, label),
  };
}

function inferPageType(name: string, url?: string): PageType {
  if (url === "/" || name === "home") return "home";
  if (/checkout/.test(name)) return "checkout";
  if (/admin/.test(name)) return "admin";
  if (/conta|account/.test(name)) return "account";
  if (/busca|search/.test(name)) return "search";
  if (/produto|product/.test(name) && (url?.includes("{") || url?.includes(":"))) return "pdp";
  if (/produtos|catalogo|colecao|categoria/.test(name)) return "plp";
  return "content";
}

function compilePage(
  ctx: Ctx,
  stmt: RheStmt,
): { page: IrPage; sections: IrSection[]; interactions: IrInteraction[] } {
  const name = requireName(ctx, stmt, "page");
  const label = `página ${name}`;
  const attrs = collectAttrs(ctx, stmt, [
    ...COMMON, "type", "view", "route-name", "layout", "title", "meta", "h1",
    "class", "rationale", "analytics", "section", "interaction",
  ], label);
  const id = strAttr(ctx, attrs, "id", label) ?? `page:${slug(name)}`;
  const url = stmt.label;
  const type = enumAttr(ctx, attrs, "type", label, PAGE_TYPES) ?? inferPageType(name, url);
  const sections = (attrs.get("section") ?? []).map((s) => compileSection(ctx, s, id));
  const seenSections = new Set<string>();
  for (const section of sections) {
    if (seenSections.has(section.id)) {
      ctx.error(`Seção duplicada na página ${name}: ${section.name}`, stmt.pos);
    }
    seenSections.add(section.id);
  }
  const classification =
    enumAttr(ctx, attrs, "class", label, COMPONENT_CLASSES) ??
    (type === "checkout" || type === "admin" ? "discard" : "generated-section");
  const optional = (key: string): Record<string, string> => {
    const value = strAttr(ctx, attrs, key, label);
    return value ? { [key === "meta" ? "metaDescription" : key === "route-name" ? "routeName" : key]: value } : {};
  };
  const analytics = listAttr(ctx, attrs, "analytics", label);
  const page: IrPage = {
    id,
    type,
    view: strAttr(ctx, attrs, "view", label) ?? name,
    ...(url ? { url } : {}),
    ...optional("route-name"),
    ...optional("layout"),
    ...optional("title"),
    ...optional("meta"),
    ...optional("h1"),
    sectionIds: sections.map((s) => s.id),
    ...(analytics ? { analyticsEvents: analytics } : {}),
    classification,
    rationale: strAttr(ctx, attrs, "rationale", label) ?? "Página declarada na linguagem .rhe.",
    confidence: confidenceOf(ctx, attrs, label),
    evidence: evidenceOf(ctx, attrs, stmt, label),
  };
  const interactions = (attrs.get("interaction") ?? []).map((s) => compileInteraction(ctx, s));
  return { page, sections, interactions };
}

function compileTokens(ctx: Ctx, stmt: RheStmt): DesignTokens {
  const label = "tokens";
  const attrs = collectAttrs(ctx, stmt, [
    "color", "font", "radius", "spacing", "breakpoint", "css", "evidence",
  ], label);
  const group = (key: string): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const entry of attrs.get(key) ?? []) {
      const [name, value] = entry.values;
      if (!name || (name.kind !== "ident" && name.kind !== "string") || !value || value.kind !== "string") {
        ctx.error(`Token ${key} deve ser: ${key} nome "valor"`, entry.pos);
      }
      out[name.value] = value.value;
    }
    return out;
  };
  const breakpoints = (attrs.get("breakpoint") ?? []).map((entry) => {
    const value = singleValue(ctx, entry, label);
    if (value.kind !== "number") ctx.error("breakpoint espera número de pixels, ex.: breakpoint 768", value.pos);
    return value.value;
  });
  return {
    colors: group("color"),
    fonts: group("font"),
    radii: group("radius"),
    spacing: group("spacing"),
    breakpoints,
    cssVariables: group("css"),
    evidence: evidenceOf(ctx, attrs, stmt, label),
  };
}

function emptyTokens(ctx: Ctx, pos: SourcePos): DesignTokens {
  return {
    colors: {}, fonts: {}, radii: {}, spacing: {}, breakpoints: [], cssVariables: {},
    evidence: [{ file: ctx.sourceName, line: pos.line, detail: "Sem tokens declarados na linguagem .rhe" }],
  };
}

function compileIntegration(ctx: Ctx, stmt: RheStmt): IrIntegration {
  const name = requireName(ctx, stmt, "integration");
  const label = `integração ${name}`;
  const attrs = collectAttrs(ctx, stmt, [...COMMON, "name", "category", "config"], label);
  return {
    id: strAttr(ctx, attrs, "id", label) ?? `integration:${slug(name)}`,
    name: strAttr(ctx, attrs, "name", label) ?? humanize(name),
    category: enumAttr(ctx, attrs, "category", label, INTEGRATION_CATEGORIES) ?? "other",
    configKeys: listAttr(ctx, attrs, "config", label) ?? [],
    confidence: confidenceOf(ctx, attrs, label),
    evidence: evidenceOf(ctx, attrs, stmt, label),
  };
}

function compileQuestion(ctx: Ctx, stmt: RheStmt): HumanQuestion {
  const name = requireName(ctx, stmt, "question");
  const label = `pergunta ${name}`;
  const attrs = collectAttrs(ctx, stmt, [...COMMON, "topic", "ask", "reason"], label);
  const ask = strAttr(ctx, attrs, "ask", label);
  if (!ask) ctx.error(`Pergunta ${name} precisa de ask "..." com a pergunta para o humano`, stmt.pos);
  return {
    id: strAttr(ctx, attrs, "id", label) ?? `q:${slug(name)}`,
    topic: strAttr(ctx, attrs, "topic", label) ?? slug(name),
    question: ask,
    reason: strAttr(ctx, attrs, "reason", label) ?? "Decisão humana necessária.",
    confidence: confidenceOf(ctx, attrs, label),
    evidence: evidenceOf(ctx, attrs, stmt, label),
  };
}

function compileRoute(ctx: Ctx, stmt: RheStmt): IrRoute {
  const method = stmt.name;
  const uri = stmt.label;
  if (!method || !uri) {
    ctx.error('Rota deve ser: route GET "/caminho" { ... }', stmt.pos);
  }
  const label = `rota ${method} ${uri}`;
  const attrs = collectAttrs(ctx, stmt, [
    ...COMMON, "route-name", "controller", "action", "area",
  ], label);
  const optional = (key: string, field: string): Record<string, string> => {
    const value = strAttr(ctx, attrs, key, label);
    return value ? { [field]: value } : {};
  };
  return {
    id: strAttr(ctx, attrs, "id", label) ?? `route:${method.toLowerCase()}:${slug(uri.replace(/\//g, "-"))}`,
    method,
    uri,
    ...optional("route-name", "name"),
    ...optional("controller", "controller"),
    ...optional("action", "action"),
    area: enumAttr(ctx, attrs, "area", label, ROUTE_AREAS) ?? "storefront",
    confidence: confidenceOf(ctx, attrs, label),
    evidence: evidenceOf(ctx, attrs, stmt, label),
  };
}

function compileModel(ctx: Ctx, stmt: RheStmt): IrModel {
  const name = requireName(ctx, stmt, "model");
  const label = `model ${name}`;
  const attrs = collectAttrs(ctx, stmt, [
    ...COMMON, "table", "inferred", "fillable", "cast", "relationship",
  ], label);
  const casts: Record<string, string> = {};
  for (const entry of attrs.get("cast") ?? []) {
    const [field, type] = entry.values;
    if (!field || field.kind !== "ident" || !type || (type.kind !== "ident" && type.kind !== "string")) {
      ctx.error(`cast em ${label} deve ser: cast campo tipo`, entry.pos);
    }
    casts[field.value] = type.value;
  }
  const relationships = (attrs.get("relationship") ?? []).map((entry) => {
    const [method, type, target] = entry.values;
    if (!method || method.kind !== "ident" || !type || type.kind !== "ident" || !target || target.kind !== "ident") {
      ctx.error(`relationship em ${label} deve ser: relationship metodo tipo Alvo`, entry.pos);
    }
    const relAttrs = collectAttrs(ctx, entry, ["evidence"], label);
    return {
      method: method.value,
      type: type.value,
      target: target.value,
      evidence: evidenceOf(ctx, relAttrs, entry, label),
    };
  });
  return {
    id: strAttr(ctx, attrs, "id", label) ?? `model:${slug(name)}`,
    name,
    table: strAttr(ctx, attrs, "table", label) ?? slug(name),
    tableInferred: boolAttr(ctx, attrs, "inferred", label) ?? false,
    fillable: listAttr(ctx, attrs, "fillable", label) ?? [],
    casts,
    relationships,
    confidence: confidenceOf(ctx, attrs, label),
    evidence: evidenceOf(ctx, attrs, stmt, label),
  };
}

function compileTable(ctx: Ctx, stmt: RheStmt): IrTable {
  const name = requireName(ctx, stmt, "table");
  const label = `tabela ${name}`;
  const attrs = collectAttrs(ctx, stmt, [...COMMON, "column"], label);
  const columns = (attrs.get("column") ?? []).map((entry) => {
    const columnName = entry.name;
    const type = entry.label;
    if (!columnName) ctx.error(`Coluna em ${label} deve ser: column nome tipo { ... }`, entry.pos);
    const colAttrs = collectAttrs(ctx, entry, ["nullable", "unique", "default", "evidence"], label);
    const def = strAttr(ctx, colAttrs, "default", label);
    return {
      name: columnName,
      type: type ?? "string",
      nullable: boolAttr(ctx, colAttrs, "nullable", label) ?? false,
      unique: boolAttr(ctx, colAttrs, "unique", label) ?? false,
      ...(def !== undefined ? { default: def } : {}),
      evidence: evidenceOf(ctx, colAttrs, entry, label),
    };
  });
  return {
    id: strAttr(ctx, attrs, "id", label) ?? `table:${slug(name)}`,
    name,
    columns,
    confidence: confidenceOf(ctx, attrs, label),
    evidence: evidenceOf(ctx, attrs, stmt, label),
  };
}

function compileCodeUnit(ctx: Ctx, stmt: RheStmt): IrCodeUnit {
  const name = requireName(ctx, stmt, "code");
  const label = `código ${name}`;
  const attrs = collectAttrs(ctx, stmt, [...COMMON, "kind", "method"], label);
  const kind = enumAttr(ctx, attrs, "kind", label, ["controller", "service"] as const) ?? "service";
  const methods = (attrs.get("method") ?? []).map((entry) => {
    const methodName = entry.name;
    if (!methodName) ctx.error(`Método em ${label} deve ser: method nome { ... }`, entry.pos);
    const mAttrs = collectAttrs(ctx, entry, [
      "visibility", "params", "returns", "view", "signals", "evidence",
    ], label);
    const returns = strAttr(ctx, mAttrs, "returns", label);
    const view = strAttr(ctx, mAttrs, "view", label);
    return {
      name: methodName,
      visibility: strAttr(ctx, mAttrs, "visibility", label) ?? "public",
      params: strAttr(ctx, mAttrs, "params", label) ?? "",
      ...(returns ? { returnType: returns } : {}),
      ...(view ? { returnsView: view } : {}),
      signals: listAttr(ctx, mAttrs, "signals", label) ?? [],
      evidence: evidenceOf(ctx, mAttrs, entry, label),
    };
  });
  return {
    id: strAttr(ctx, attrs, "id", label) ?? `code:${slug(name)}`,
    name,
    kind,
    methods,
    confidence: confidenceOf(ctx, attrs, label),
    evidence: evidenceOf(ctx, attrs, stmt, label),
  };
}

function compileIdMap(ctx: Ctx, stmt: RheStmt): StoreIrV1["idMap"] {
  const label = "idmap";
  const attrs = collectAttrs(ctx, stmt, ["note", "entry"], label);
  const entries: IdMapEntry[] = (attrs.get("entry") ?? []).map((entry) => {
    const eAttrs = collectAttrs(ctx, entry, [
      "source-kind", "source-id", "target-kind", "target-id", "strategy",
    ], label);
    const required = (key: string): string => {
      const value = strAttr(ctx, eAttrs, key, label);
      if (!value) ctx.error(`entry do idmap precisa de ${key}`, entry.pos);
      return value;
    };
    const targetStmt = one(ctx, eAttrs, "target-id", label);
    let targetId: string | null = null;
    if (targetStmt) {
      const v = singleValue(ctx, targetStmt, label);
      if (v.kind === "string") targetId = v.value;
      else if (v.kind !== "null") ctx.error("target-id do idmap deve ser texto ou null", v.pos);
    }
    return {
      sourceKind: required("source-kind"),
      sourceId: required("source-id"),
      targetKind: required("target-kind"),
      targetId,
      strategy: required("strategy"),
    };
  });
  return {
    entries,
    note: strAttr(ctx, attrs, "note", label) ??
      "Mapa origem→destino: targetId nasce null e é preenchido pela importação real; a estratégia por item garante idempotência (rodar de novo atualiza, não duplica).",
  };
}

function recordId(ctx: Ctx, stmt: RheStmt, label: string): string {
  const id = stmt.label ?? stmt.name;
  if (!id) ctx.error(`Registro ${label} precisa do id, ex.: ${stmt.key} "1" { ... }`, stmt.pos);
  return id;
}

function compileData(ctx: Ctx, stmt: RheStmt): IrData {
  const label = "data";
  const attrs = collectAttrs(ctx, stmt, [
    "source-file", "tables", "rows", "dropped", "warning", "mapping",
    "category", "product", "sku", "customer", "coupon", "order",
  ], label);
  const mappings = (attrs.get("mapping") ?? []).map((entry) => {
    const mAttrs = collectAttrs(ctx, entry, ["entity", "table", "columns", "confidence", "evidence"], label);
    const columns: Record<string, string> = {};
    const columnsStmt = one(ctx, mAttrs, "columns", label);
    for (const field of columnsStmt?.body ?? []) {
      const value = field.values[0];
      if (!value || (value.kind !== "ident" && value.kind !== "string")) {
        ctx.error(`columns do mapping deve ser: campo coluna_de_origem`, field.pos);
      }
      columns[field.key] = value.value;
    }
    return {
      entity: strAttr(ctx, mAttrs, "entity", label) ?? "",
      table: strAttr(ctx, mAttrs, "table", label) ?? "",
      columns,
      confidence: confidenceOf(ctx, mAttrs, label),
      evidence: evidenceOf(ctx, mAttrs, entry, label),
    };
  });
  const base = (entry: RheStmt, extra: string[]) =>
    collectAttrs(ctx, entry, [...COMMON, ...extra], label);
  const categories = (attrs.get("category") ?? []).map((entry) => {
    const a = base(entry, ["name", "slug", "parent"]);
    const slugValue = strAttr(ctx, a, "slug", label);
    const parent = strAttr(ctx, a, "parent", label);
    return {
      id: recordId(ctx, entry, "category"),
      name: strAttr(ctx, a, "name", label) ?? "",
      ...(slugValue ? { slug: slugValue } : {}),
      ...(parent ? { parentId: parent } : {}),
      confidence: confidenceOf(ctx, a, label),
      evidence: evidenceOf(ctx, a, entry, label),
    };
  });
  const products = (attrs.get("product") ?? []).map((entry) => {
    const a = base(entry, ["name", "slug", "description", "category", "price", "price-promo", "stock", "image"]);
    const opt = (key: string, field: string): Record<string, string> => {
      const v = strAttr(ctx, a, key, label);
      return v ? { [field]: v } : {};
    };
    const promo = numAttr(ctx, a, "price-promo", label);
    return {
      id: recordId(ctx, entry, "product"),
      name: strAttr(ctx, a, "name", label) ?? "",
      ...opt("slug", "slug"),
      ...opt("description", "description"),
      ...opt("category", "categoryId"),
      price: numAttr(ctx, a, "price", label) ?? 0,
      ...(promo !== undefined ? { pricePromo: promo } : {}),
      stock: numAttr(ctx, a, "stock", label) ?? 0,
      ...opt("image", "image"),
      confidence: confidenceOf(ctx, a, label),
      evidence: evidenceOf(ctx, a, entry, label),
    };
  });
  const skus = (attrs.get("sku") ?? []).map((entry) => {
    const a = base(entry, ["product", "name", "ref", "price", "stock", "synthesized"]);
    const ref = strAttr(ctx, a, "ref", label);
    const price = numAttr(ctx, a, "price", label);
    const stock = numAttr(ctx, a, "stock", label);
    return {
      id: recordId(ctx, entry, "sku"),
      productId: strAttr(ctx, a, "product", label) ?? "",
      name: strAttr(ctx, a, "name", label) ?? "",
      ...(ref ? { refId: ref } : {}),
      ...(price !== undefined ? { price } : {}),
      ...(stock !== undefined ? { stock } : {}),
      synthesized: boolAttr(ctx, a, "synthesized", label) ?? false,
      confidence: confidenceOf(ctx, a, label),
      evidence: evidenceOf(ctx, a, entry, label),
    };
  });
  const customers = (attrs.get("customer") ?? []).map((entry) => {
    const a = base(entry, ["name", "email", "document", "phone"]);
    const document = strAttr(ctx, a, "document", label);
    const phone = strAttr(ctx, a, "phone", label);
    return {
      id: recordId(ctx, entry, "customer"),
      name: strAttr(ctx, a, "name", label) ?? "",
      email: strAttr(ctx, a, "email", label) ?? "",
      ...(document ? { document } : {}),
      ...(phone ? { phone } : {}),
      confidence: confidenceOf(ctx, a, label),
      evidence: evidenceOf(ctx, a, entry, label),
    };
  });
  const coupons = (attrs.get("coupon") ?? []).map((entry) => {
    const a = base(entry, ["code", "percent", "amount", "expires"]);
    const percent = numAttr(ctx, a, "percent", label);
    const amount = numAttr(ctx, a, "amount", label);
    const expires = strAttr(ctx, a, "expires", label);
    return {
      id: recordId(ctx, entry, "coupon"),
      code: strAttr(ctx, a, "code", label) ?? "",
      ...(percent !== undefined ? { percent } : {}),
      ...(amount !== undefined ? { amount } : {}),
      ...(expires ? { expiresAt: expires } : {}),
      confidence: confidenceOf(ctx, a, label),
      evidence: evidenceOf(ctx, a, entry, label),
    };
  });
  const orders = (attrs.get("order") ?? []).map((entry) => {
    const a = base(entry, ["customer", "status", "total", "discount", "shipping", "created-at", "item"]);
    const orderId = recordId(ctx, entry, "order");
    const items = (a.get("item") ?? []).map((item) => {
      const ia = collectAttrs(ctx, item, ["product", "sku", "name", "quantity", "unit-price"], label);
      const product = strAttr(ctx, ia, "product", label);
      const sku = strAttr(ctx, ia, "sku", label);
      const itemName = strAttr(ctx, ia, "name", label);
      return {
        id: recordId(ctx, item, "item"),
        orderId,
        ...(product ? { productId: product } : {}),
        ...(sku ? { skuId: sku } : {}),
        ...(itemName ? { name: itemName } : {}),
        quantity: numAttr(ctx, ia, "quantity", label) ?? 1,
        unitPrice: numAttr(ctx, ia, "unit-price", label) ?? 0,
      };
    });
    const customer = strAttr(ctx, a, "customer", label);
    const createdAt = strAttr(ctx, a, "created-at", label);
    return {
      id: orderId,
      ...(customer ? { customerId: customer } : {}),
      status: strAttr(ctx, a, "status", label) ?? "unknown",
      total: numAttr(ctx, a, "total", label) ?? 0,
      discount: numAttr(ctx, a, "discount", label) ?? 0,
      shipping: numAttr(ctx, a, "shipping", label) ?? 0,
      ...(createdAt ? { createdAt } : {}),
      items,
      confidence: confidenceOf(ctx, a, label),
      evidence: evidenceOf(ctx, a, entry, label),
    };
  });
  const warnings = (attrs.get("warning") ?? []).map((entry) => {
    const v = singleValue(ctx, entry, label);
    if (v.kind !== "string") ctx.error("warning em data espera texto entre aspas", v.pos);
    return v.value;
  });
  return {
    source: {
      file: strAttr(ctx, attrs, "source-file", label) ?? ctx.sourceName,
      tablesFound: numAttr(ctx, attrs, "tables", label) ?? 0,
      rowsRead: numAttr(ctx, attrs, "rows", label) ?? 0,
      droppedSensitiveColumns: listAttr(ctx, attrs, "dropped", label) ?? [],
    },
    mappings,
    categories,
    products,
    skus,
    customers,
    coupons,
    orders,
    counts: {
      categories: categories.length,
      products: products.length,
      skus: skus.length,
      customers: customers.length,
      coupons: coupons.length,
      orders: orders.length,
      orderItems: orders.reduce((acc, order) => acc + order.items.length, 0),
    },
    warnings,
  };
}

// ------------------------------------------------------------ principal

const TOP_LEVEL = [
  "store", "source", "rule", "page", "tokens", "integration", "question",
  "redirect", "route", "model", "table", "code", "idmap", "data", "seo",
  "interaction",
];

export function compileRhe(source: string, options: CompileOptions = {}): StoreIrV1 {
  const ctx = new Ctx(source, options.sourceName ?? "loja.rhe");
  const file = parseRhe(source);
  if (file.version !== 1) {
    ctx.error(
      `Versão da linguagem .rhe não suportada: rhe ${file.version} (esta versão do motor lê rhe 1)`,
      { line: 1, column: 5 },
    );
  }

  let store: StoreIrV1["store"];
  let sourceMeta: StoreIrV1["source"] | undefined;
  let generatedAt: string | undefined;
  const rules: RuleIntent[] = [];
  const pages: IrPage[] = [];
  const sections: IrSection[] = [];
  const globalInteractions: IrInteraction[] = [];
  let tokens: DesignTokens | undefined;
  const integrations: IrIntegration[] = [];
  const questions: HumanQuestion[] = [];
  const redirects: IrRedirect[] = [];
  const routes: IrRoute[] = [];
  const models: IrModel[] = [];
  const tables: IrTable[] = [];
  const codeUnits: IrCodeUnit[] = [];
  let idMap: StoreIrV1["idMap"] | undefined;
  let data: IrData | undefined;
  const seoDecls: StoreIrV1["presentation"]["seo"] = [];

  const seen = new Map<string, SourcePos>();
  const checkDuplicate = (kind: string, name: string, pos: SourcePos): void => {
    const key = `${kind}:${name}`;
    if (seen.has(key)) ctx.error(`${kind} duplicado: "${name}" já foi declarado neste arquivo`, pos);
    seen.set(key, pos);
  };

  for (const decl of file.declarations) {
    if (!TOP_LEVEL.includes(decl.key)) {
      ctx.error(
        `Bloco desconhecido: "${decl.key}". Blocos válidos: ${TOP_LEVEL.join(", ")}`,
        decl.pos,
      );
    }
    switch (decl.key) {
      case "store": {
        if (store) ctx.error("Bloco store duplicado: a loja se declara uma vez só", decl.pos);
        const attrs = collectAttrs(ctx, decl, ["currency", "locale"], "store");
        const storeName = decl.label;
        if (!storeName) ctx.error('Bloco store precisa do nome: store "Minha Loja" { ... }', decl.pos);
        store = {
          name: storeName as string,
          currency: strAttr(ctx, attrs, "currency", "store") ?? "BRL",
          locale: strAttr(ctx, attrs, "locale", "store") ?? "pt-BR",
        };
        break;
      }
      case "source": {
        const attrs = collectAttrs(ctx, decl, [
          "project", "languages", "frameworks", "files-scanned", "files-skipped",
          "readers", "warning", "generated-at",
        ], "source");
        generatedAt = strAttr(ctx, attrs, "generated-at", "source");
        sourceMeta = {
          projectName: strAttr(ctx, attrs, "project", "source") ?? "loja",
          languages: listAttr(ctx, attrs, "languages", "source") ?? [],
          frameworks: listAttr(ctx, attrs, "frameworks", "source") ?? [],
          filesScanned: numAttr(ctx, attrs, "files-scanned", "source") ?? 0,
          filesSkipped: numAttr(ctx, attrs, "files-skipped", "source") ?? 0,
          warnings: (attrs.get("warning") ?? []).map((entry) => {
            const v = singleValue(ctx, entry, "source");
            if (v.kind !== "string") ctx.error("warning em source espera texto entre aspas", v.pos);
            return (v as { value: string }).value;
          }),
          readersUsed: listAttr(ctx, attrs, "readers", "source") ?? ["rhe"],
        };
        break;
      }
      case "rule": {
        const rule = compileRule(ctx, decl);
        checkDuplicate("rule", rule.id, decl.pos);
        rules.push(rule);
        break;
      }
      case "page": {
        const compiled = compilePage(ctx, decl);
        checkDuplicate("page", compiled.page.id, decl.pos);
        if (compiled.page.url) checkDuplicate("rota de página", compiled.page.url, decl.pos);
        pages.push(compiled.page);
        sections.push(...compiled.sections);
        globalInteractions.push(...compiled.interactions);
        break;
      }
      case "tokens":
        if (tokens) ctx.error("Bloco tokens duplicado", decl.pos);
        tokens = compileTokens(ctx, decl);
        break;
      case "integration": {
        const integration = compileIntegration(ctx, decl);
        checkDuplicate("integration", integration.id, decl.pos);
        integrations.push(integration);
        break;
      }
      case "question": {
        const question = compileQuestion(ctx, decl);
        checkDuplicate("question", question.id, decl.pos);
        questions.push(question);
        break;
      }
      case "redirect": {
        const [from, to, status] = decl.values;
        const attrs = collectAttrs(ctx, decl, ["note"], "redirect");
        const note = strAttr(ctx, attrs, "note", "redirect");
        const redirect: IrRedirect = {
          from: (from as RheValue & { kind: "string" }).value,
          to: (to as RheValue & { kind: "string" }).value,
          status: (status as RheValue & { kind: "number" }).value,
          ...(note ? { note } : {}),
        };
        checkDuplicate("redirect", redirect.from, decl.pos);
        redirects.push(redirect);
        break;
      }
      case "route": {
        const route = compileRoute(ctx, decl);
        checkDuplicate("route", `${route.method} ${route.uri}`, decl.pos);
        routes.push(route);
        break;
      }
      case "model": {
        const model = compileModel(ctx, decl);
        checkDuplicate("model", model.id, decl.pos);
        models.push(model);
        break;
      }
      case "table": {
        const table = compileTable(ctx, decl);
        checkDuplicate("table", table.id, decl.pos);
        tables.push(table);
        break;
      }
      case "code": {
        const unit = compileCodeUnit(ctx, decl);
        checkDuplicate("code", unit.id, decl.pos);
        codeUnits.push(unit);
        break;
      }
      case "idmap":
        if (idMap) ctx.error("Bloco idmap duplicado", decl.pos);
        idMap = compileIdMap(ctx, decl);
        break;
      case "data":
        if (data) ctx.error("Bloco data duplicado", decl.pos);
        data = compileData(ctx, decl);
        break;
      case "seo": {
        const attrs = collectAttrs(ctx, decl, ["title", "meta", "page"], "seo");
        const seoUrl = decl.label;
        if (!seoUrl) ctx.error('Bloco seo precisa da URL: seo "/caminho" { ... }', decl.pos);
        const title = strAttr(ctx, attrs, "title", "seo");
        const meta = strAttr(ctx, attrs, "meta", "seo");
        seoDecls.push({
          url: seoUrl as string,
          ...(title ? { title } : {}),
          ...(meta ? { metaDescription: meta } : {}),
          pageId: strAttr(ctx, attrs, "page", "seo") ?? "",
        });
        break;
      }
      case "interaction":
        globalInteractions.push(compileInteraction(ctx, decl));
        break;
    }
  }

  const seo = seoDecls.length > 0
    ? seoDecls
    : pages
        .filter((page) => page.url)
        .map((page) => ({
          url: page.url as string,
          ...(page.title ? { title: page.title } : {}),
          ...(page.metaDescription ? { metaDescription: page.metaDescription } : {}),
          pageId: page.id,
        }));

  const ir: StoreIrV1 = {
    version: STORE_IR_V1_VERSION,
    generatedAt: generatedAt ?? new Date().toISOString(),
    ...(store ? { store } : {}),
    ...(redirects.length > 0 ? { redirects } : {}),
    source: sourceMeta ?? {
      projectName: store ? slug(store.name) : "loja",
      languages: [],
      frameworks: [],
      filesScanned: 0,
      filesSkipped: 0,
      warnings: [],
      readersUsed: ["rhe"],
    },
    backend: { routes, models, tables, codeUnits, integrations },
    rules,
    presentation: {
      pages,
      sections,
      tokens: tokens ?? emptyTokens(ctx, { line: 1, column: 1 }),
      interactions: globalInteractions,
      seo,
    },
    idMap: idMap ?? {
      entries: [],
      note: "Mapa origem→destino: targetId nasce null e é preenchido pela importação real; a estratégia por item garante idempotência (rodar de novo atualiza, não duplica).",
    },
    ...(data ? { data } : {}),
    questions,
  };

  const validation = validateStoreIrV1(ir);
  if (!validation.valid) {
    throw new RheError(
      `A loja declarada gera uma Store IR inválida:\n- ${validation.errors.join("\n- ")}`,
      source,
      { line: 1, column: 1 },
    );
  }
  return ir;
}

/** Valida sem gerar IR (comando check): devolve o erro ou null. */
export function checkRhe(source: string, options: CompileOptions = {}): RheError | null {
  try {
    compileRhe(source, options);
    return null;
  } catch (error) {
    if (error instanceof RheError) return error;
    throw error;
  }
}
