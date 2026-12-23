/**
 * Descompilador Store IR v1 → linguagem .rhe canônica.
 *
 * A saída é estável: descompilar, compilar e descompilar de novo produz o
 * mesmo texto. É a forma que um humano revisa e edita — a IR JSON continua
 * sendo o formato que os geradores consomem.
 */
import type {
  EvidenceRef,
  IrInteraction,
  IrSection,
  RuleIntent,
  StoreIrV1,
} from "../store-ir-v1";
import { formatNumber } from "./parser";

export interface DecompileOptions {
  /**
   * Incluir registros de dados (catálogo, clientes, pedidos) no .rhe.
   * Padrão: true (ida e volta completa). O artefato loja.rhe da análise usa
   * false: especificação legível sem PII de cliente.
   */
  includeData?: boolean;
}

const q = (value: string): string => JSON.stringify(value);
const identOrQuoted = (value: string): string =>
  /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(value) ? value : q(value);
const list = (values: string[]): string =>
  `[${values.map((v) => (/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(v) ? v : q(v))).join(", ")}]`;

function identName(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  return /^[A-Za-z_]/.test(cleaned) ? cleaned : fallback;
}

function nameFromId(id: string, prefix: string, fallback: string): string {
  const rest = id.startsWith(prefix) ? id.slice(prefix.length) : id;
  return identName(rest.replace(/-/g, "_"), fallback);
}

class Writer {
  private lines: string[] = [];
  private depth = 0;

  line(text = ""): void {
    this.lines.push(text ? `${"  ".repeat(this.depth)}${text}` : "");
  }

  block(header: string, body: () => void): void {
    this.line(`${header} {`);
    this.depth += 1;
    body();
    this.depth -= 1;
    this.line("}");
  }

  toString(): string {
    return `${this.lines.join("\n").replace(/\n{3,}/g, "\n\n")}\n`;
  }
}

function writeEvidence(w: Writer, evidence: EvidenceRef[]): void {
  for (const e of evidence) {
    w.line(`evidence ${q(`${e.file}:${e.line}`)} ${q(e.detail)}`);
  }
}

function writeInteraction(w: Writer, interaction: IrInteraction): void {
  w.block(`interaction ${interaction.kind}`, () => {
    w.line(`description ${q(interaction.description)}`);
    if (interaction.action) w.line(`action ${q(interaction.action)}`);
    if (interaction.method) w.line(`method ${interaction.method}`);
    if (interaction.fields.length > 0) w.line(`fields ${list(interaction.fields)}`);
    writeEvidence(w, interaction.evidence);
  });
}

function writeRule(w: Writer, rule: RuleIntent): void {
  w.block(`rule ${nameFromId(rule.id, "rule:", "regra")}`, () => {
    w.line(`id ${q(rule.id)}`);
    w.line(`kind ${rule.kind}`);
    w.line(`title ${q(rule.title)}`);
    const condition = rule.condition;
    if (condition) {
      if (condition.type === "subtotal_gte" && typeof condition.value === "number") {
        w.line(`when cart.subtotal >= ${formatNumber(condition.value)}`);
        w.line(`condition ${q(condition.description)}`);
      } else if (condition.type === "expression" && typeof condition.value === "string") {
        w.line(`when ${condition.value}`);
        w.line(`condition ${q(condition.description)}`);
      } else {
        w.line(`condition-type ${condition.type}`);
        if (condition.value !== undefined) {
          w.line(
            `condition-value ${typeof condition.value === "number" ? formatNumber(condition.value) : q(condition.value)}`,
          );
        }
        w.line(`condition ${q(condition.description)}`);
      }
    }
    const effect = rule.effect;
    if (effect) {
      const value = effect.value;
      switch (effect.type) {
        case "free_shipping":
          w.line("then shipping = 0");
          break;
        case "shipping_price":
          if (typeof value === "number") w.line(`then shipping = ${formatNumber(value)}`);
          else w.line(`effect-type ${effect.type}`);
          break;
        case "discount_percent":
          if (typeof value === "number") w.line(`then discount ${formatNumber(value)}%`);
          else w.line(`effect-type ${effect.type}`);
          break;
        case "discount_amount":
          if (typeof value === "number") w.line(`then discount amount ${formatNumber(value)}`);
          else w.line(`effect-type ${effect.type}`);
          break;
        case "cashback_percent":
          if (typeof value === "number") w.line(`then cashback ${formatNumber(value)}%`);
          else w.line(`effect-type ${effect.type}`);
          break;
        case "points_per_amount":
          if (typeof value === "number") w.line(`then points 1 per ${formatNumber(value)}`);
          else w.line(`effect-type ${effect.type}`);
          break;
        case "payment_methods":
          if (typeof value === "string") w.line(`then payment ${list(value.split(","))}`);
          else w.line(`effect-type ${effect.type}`);
          break;
        default:
          w.line(`effect-type ${effect.type}`);
          if (value !== undefined) {
            w.line(`effect-value ${typeof value === "number" ? formatNumber(value) : q(value)}`);
          }
      }
      w.line(`effect ${q(effect.description)}`);
    }
    w.line(`vtex ${q(rule.vtexHome)}`);
    w.line(`confidence ${formatNumber(rule.confidence)}`);
    writeEvidence(w, rule.evidence);
  });
}

function writeSection(w: Writer, section: IrSection): void {
  w.block(`section ${identName(section.name, "secao")}`, () => {
    w.line(`id ${q(section.id)}`);
    if (identName(section.name, "secao") !== section.name) w.line(`name ${q(section.name)}`);
    w.line(`kind ${identOrQuoted(section.kind)}`);
    w.line(`class ${section.classification}`);
    w.line(`rationale ${q(section.rationale)}`);
    if (section.headings.length > 0) w.line(`headings ${list(section.headings)}`);
    if (section.texts.length > 0) w.line(`texts ${list(section.texts)}`);
    if (section.includes.length > 0) w.line(`includes ${list(section.includes)}`);
    if (section.candidateReuse !== undefined) w.line(`reuse ${section.candidateReuse}`);
    if (section.reuseNote) w.line(`reuse-note ${q(section.reuseNote)}`);
    for (const interaction of section.interactions) writeInteraction(w, interaction);
    w.line(`confidence ${formatNumber(section.confidence)}`);
    writeEvidence(w, section.evidence);
  });
}

export function decompileToRhe(ir: StoreIrV1, options: DecompileOptions = {}): string {
  const includeData = options.includeData ?? true;
  const w = new Writer();
  w.line("# Loja descrita na linguagem .rhe — forma legível e editável da Store IR.");
  w.line("# Compile com: storhe compile loja.rhe --out store-ir.json");
  w.line("rhe 1");
  w.line();

  if (ir.store) {
    w.block(`store ${q(ir.store.name)}`, () => {
      w.line(`currency ${ir.store?.currency}`);
      w.line(`locale ${ir.store?.locale}`);
    });
    w.line();
  }

  w.block("source", () => {
    w.line(`project ${q(ir.source.projectName)}`);
    if (ir.source.languages.length > 0) w.line(`languages ${list(ir.source.languages)}`);
    if (ir.source.frameworks.length > 0) w.line(`frameworks ${list(ir.source.frameworks)}`);
    w.line(`files-scanned ${ir.source.filesScanned}`);
    w.line(`files-skipped ${ir.source.filesSkipped}`);
    if (ir.source.readersUsed.length > 0) w.line(`readers ${list(ir.source.readersUsed)}`);
    for (const warning of ir.source.warnings) w.line(`warning ${q(warning)}`);
    w.line(`generated-at ${q(ir.generatedAt)}`);
  });
  w.line();

  for (const rule of ir.rules) {
    writeRule(w, rule);
    w.line();
  }

  const sectionsByPage = new Map<string, IrSection[]>();
  for (const section of ir.presentation.sections) {
    const listForPage = sectionsByPage.get(section.pageId) ?? [];
    listForPage.push(section);
    sectionsByPage.set(section.pageId, listForPage);
  }
  for (const page of ir.presentation.pages) {
    const name = nameFromId(page.id, "page:", identName(page.view, "pagina"));
    const header = page.url ? `page ${name} ${q(page.url)}` : `page ${name}`;
    w.block(header, () => {
      w.line(`id ${q(page.id)}`);
      w.line(`type ${page.type}`);
      w.line(`view ${q(page.view)}`);
      if (page.routeName) w.line(`route-name ${q(page.routeName)}`);
      if (page.layout) w.line(`layout ${q(page.layout)}`);
      if (page.title) w.line(`title ${q(page.title)}`);
      if (page.metaDescription) w.line(`meta ${q(page.metaDescription)}`);
      if (page.h1) w.line(`h1 ${q(page.h1)}`);
      w.line(`class ${page.classification}`);
      w.line(`rationale ${q(page.rationale)}`);
      if (page.analyticsEvents && page.analyticsEvents.length > 0) {
        w.line(`analytics ${list(page.analyticsEvents)}`);
      }
      for (const section of sectionsByPage.get(page.id) ?? []) writeSection(w, section);
      w.line(`confidence ${formatNumber(page.confidence)}`);
      writeEvidence(w, page.evidence);
    });
    w.line();
  }

  const tokens = ir.presentation.tokens;
  const hasTokens =
    Object.keys(tokens.colors).length + Object.keys(tokens.fonts).length +
      Object.keys(tokens.radii).length + Object.keys(tokens.spacing).length +
      tokens.breakpoints.length + Object.keys(tokens.cssVariables).length > 0;
  if (hasTokens || tokens.evidence.length > 0) {
    w.block("tokens", () => {
      const group = (key: string, record: Record<string, string>): void => {
        for (const [name, value] of Object.entries(record)) {
          w.line(`${key} ${/^[A-Za-z_][A-Za-z0-9_-]*$/.test(name) ? name : q(name)} ${q(value)}`);
        }
      };
      group("color", tokens.colors);
      group("font", tokens.fonts);
      group("radius", tokens.radii);
      group("spacing", tokens.spacing);
      for (const breakpoint of tokens.breakpoints) w.line(`breakpoint ${breakpoint}`);
      group("css", tokens.cssVariables);
      writeEvidence(w, tokens.evidence);
    });
    w.line();
  }

  for (const interaction of ir.presentation.interactions) {
    writeInteraction(w, interaction);
    w.line();
  }

  for (const seo of ir.presentation.seo) {
    w.block(`seo ${q(seo.url)}`, () => {
      if (seo.title) w.line(`title ${q(seo.title)}`);
      if (seo.metaDescription) w.line(`meta ${q(seo.metaDescription)}`);
      w.line(`page ${q(seo.pageId)}`);
    });
    w.line();
  }

  for (const integration of ir.backend.integrations) {
    w.block(`integration ${nameFromId(integration.id, "integration:", "integracao")}`, () => {
      w.line(`id ${q(integration.id)}`);
      w.line(`name ${q(integration.name)}`);
      w.line(`category ${integration.category}`);
      if (integration.configKeys.length > 0) w.line(`config ${list(integration.configKeys)}`);
      w.line(`confidence ${formatNumber(integration.confidence)}`);
      writeEvidence(w, integration.evidence);
    });
    w.line();
  }

  for (const question of ir.questions) {
    w.block(`question ${nameFromId(question.id, "q:", "pergunta")}`, () => {
      w.line(`id ${q(question.id)}`);
      w.line(`topic ${q(question.topic)}`);
      w.line(`ask ${q(question.question)}`);
      w.line(`reason ${q(question.reason)}`);
      w.line(`confidence ${formatNumber(question.confidence)}`);
      writeEvidence(w, question.evidence);
    });
    w.line();
  }

  for (const redirect of ir.redirects ?? []) {
    if (redirect.note) {
      w.block(`redirect ${q(redirect.from)} -> ${q(redirect.to)} ${redirect.status}`, () => {
        w.line(`note ${q(redirect.note as string)}`);
      });
    } else {
      w.line(`redirect ${q(redirect.from)} -> ${q(redirect.to)} ${redirect.status}`);
    }
  }
  if ((ir.redirects ?? []).length > 0) w.line();

  for (const route of ir.backend.routes) {
    w.block(`route ${route.method} ${q(route.uri)}`, () => {
      w.line(`id ${q(route.id)}`);
      if (route.name) w.line(`route-name ${q(route.name)}`);
      if (route.controller) w.line(`controller ${q(route.controller)}`);
      if (route.action) w.line(`action ${q(route.action)}`);
      w.line(`area ${route.area}`);
      w.line(`confidence ${formatNumber(route.confidence)}`);
      writeEvidence(w, route.evidence);
    });
    w.line();
  }

  for (const model of ir.backend.models) {
    w.block(`model ${identName(model.name, "Model")}`, () => {
      w.line(`id ${q(model.id)}`);
      w.line(`table ${model.table}`);
      w.line(`inferred ${model.tableInferred}`);
      if (model.fillable.length > 0) w.line(`fillable ${list(model.fillable)}`);
      for (const [field, type] of Object.entries(model.casts)) w.line(`cast ${field} ${identOrQuoted(type)}`);
      for (const rel of model.relationships) {
        w.block(`relationship ${rel.method} ${rel.type} ${rel.target}`, () => {
          writeEvidence(w, rel.evidence);
        });
      }
      w.line(`confidence ${formatNumber(model.confidence)}`);
      writeEvidence(w, model.evidence);
    });
    w.line();
  }

  for (const table of ir.backend.tables) {
    w.block(`table ${identName(table.name, "tabela")}`, () => {
      w.line(`id ${q(table.id)}`);
      for (const column of table.columns) {
        w.block(`column ${identName(column.name, "coluna")} ${identOrQuoted(column.type)}`, () => {
          w.line(`nullable ${column.nullable}`);
          w.line(`unique ${column.unique}`);
          if (column.default !== undefined) w.line(`default ${q(column.default)}`);
          writeEvidence(w, column.evidence);
        });
      }
      w.line(`confidence ${formatNumber(table.confidence)}`);
      writeEvidence(w, table.evidence);
    });
    w.line();
  }

  for (const unit of ir.backend.codeUnits) {
    w.block(`code ${identName(unit.name, "Codigo")}`, () => {
      w.line(`id ${q(unit.id)}`);
      w.line(`kind ${unit.kind}`);
      for (const method of unit.methods) {
        w.block(`method ${identName(method.name, "metodo")}`, () => {
          w.line(`visibility ${method.visibility}`);
          w.line(`params ${q(method.params)}`);
          if (method.returnType) w.line(`returns ${q(method.returnType)}`);
          if (method.returnsView) w.line(`view ${q(method.returnsView)}`);
          if (method.signals.length > 0) w.line(`signals ${list(method.signals)}`);
          writeEvidence(w, method.evidence);
        });
      }
      w.line(`confidence ${formatNumber(unit.confidence)}`);
      writeEvidence(w, unit.evidence);
    });
    w.line();
  }

  if (ir.idMap.entries.length > 0) {
    w.block("idmap", () => {
      w.line(`note ${q(ir.idMap.note)}`);
      for (const entry of ir.idMap.entries) {
        w.block("entry", () => {
          w.line(`source-kind ${q(entry.sourceKind)}`);
          w.line(`source-id ${q(entry.sourceId)}`);
          w.line(`target-kind ${q(entry.targetKind)}`);
          w.line(`target-id ${entry.targetId === null ? "null" : q(entry.targetId)}`);
          w.line(`strategy ${q(entry.strategy)}`);
        });
      }
    });
    w.line();
  }

  if (ir.data && includeData) {
    const data = ir.data;
    w.block("data", () => {
      w.line(`source-file ${q(data.source.file)}`);
      w.line(`tables ${data.source.tablesFound}`);
      w.line(`rows ${data.source.rowsRead}`);
      if (data.source.droppedSensitiveColumns.length > 0) {
        w.line(`dropped ${list(data.source.droppedSensitiveColumns)}`);
      }
      for (const warning of data.warnings) w.line(`warning ${q(warning)}`);
      for (const mapping of data.mappings) {
        w.block("mapping", () => {
          w.line(`entity ${mapping.entity}`);
          w.line(`table ${mapping.table}`);
          w.block("columns", () => {
            for (const [field, column] of Object.entries(mapping.columns)) {
              w.line(`${field} ${column}`);
            }
          });
          w.line(`confidence ${formatNumber(mapping.confidence)}`);
          writeEvidence(w, mapping.evidence);
        });
      }
      for (const category of data.categories) {
        w.block(`category ${q(category.id)}`, () => {
          w.line(`name ${q(category.name)}`);
          if (category.slug) w.line(`slug ${q(category.slug)}`);
          if (category.parentId) w.line(`parent ${q(category.parentId)}`);
          w.line(`confidence ${formatNumber(category.confidence)}`);
          writeEvidence(w, category.evidence);
        });
      }
      for (const product of data.products) {
        w.block(`product ${q(product.id)}`, () => {
          w.line(`name ${q(product.name)}`);
          if (product.slug) w.line(`slug ${q(product.slug)}`);
          if (product.description) w.line(`description ${q(product.description)}`);
          if (product.categoryId) w.line(`category ${q(product.categoryId)}`);
          w.line(`price ${formatNumber(product.price)}`);
          if (product.pricePromo !== undefined) w.line(`price-promo ${formatNumber(product.pricePromo)}`);
          w.line(`stock ${formatNumber(product.stock)}`);
          if (product.image) w.line(`image ${q(product.image)}`);
          w.line(`confidence ${formatNumber(product.confidence)}`);
          writeEvidence(w, product.evidence);
        });
      }
      for (const sku of data.skus) {
        w.block(`sku ${q(sku.id)}`, () => {
          w.line(`product ${q(sku.productId)}`);
          w.line(`name ${q(sku.name)}`);
          if (sku.refId) w.line(`ref ${q(sku.refId)}`);
          if (sku.price !== undefined) w.line(`price ${formatNumber(sku.price)}`);
          if (sku.stock !== undefined) w.line(`stock ${formatNumber(sku.stock)}`);
          w.line(`synthesized ${sku.synthesized}`);
          w.line(`confidence ${formatNumber(sku.confidence)}`);
          writeEvidence(w, sku.evidence);
        });
      }
      for (const customer of data.customers) {
        w.block(`customer ${q(customer.id)}`, () => {
          w.line(`name ${q(customer.name)}`);
          w.line(`email ${q(customer.email)}`);
          if (customer.document) w.line(`document ${q(customer.document)}`);
          if (customer.phone) w.line(`phone ${q(customer.phone)}`);
          w.line(`confidence ${formatNumber(customer.confidence)}`);
          writeEvidence(w, customer.evidence);
        });
      }
      for (const coupon of data.coupons) {
        w.block(`coupon ${q(coupon.id)}`, () => {
          w.line(`code ${q(coupon.code)}`);
          if (coupon.percent !== undefined) w.line(`percent ${formatNumber(coupon.percent)}`);
          if (coupon.amount !== undefined) w.line(`amount ${formatNumber(coupon.amount)}`);
          if (coupon.expiresAt) w.line(`expires ${q(coupon.expiresAt)}`);
          w.line(`confidence ${formatNumber(coupon.confidence)}`);
          writeEvidence(w, coupon.evidence);
        });
      }
      for (const order of data.orders) {
        w.block(`order ${q(order.id)}`, () => {
          if (order.customerId) w.line(`customer ${q(order.customerId)}`);
          w.line(`status ${q(order.status)}`);
          w.line(`total ${formatNumber(order.total)}`);
          w.line(`discount ${formatNumber(order.discount)}`);
          w.line(`shipping ${formatNumber(order.shipping)}`);
          if (order.createdAt) w.line(`created-at ${q(order.createdAt)}`);
          for (const item of order.items) {
            w.block(`item ${q(item.id)}`, () => {
              if (item.productId) w.line(`product ${q(item.productId)}`);
              if (item.skuId) w.line(`sku ${q(item.skuId)}`);
              if (item.name) w.line(`name ${q(item.name)}`);
              w.line(`quantity ${formatNumber(item.quantity)}`);
              w.line(`unit-price ${formatNumber(item.unitPrice)}`);
            });
          }
          w.line(`confidence ${formatNumber(order.confidence)}`);
          writeEvidence(w, order.evidence);
        });
      }
    });
    w.line();
  } else if (ir.data && !includeData) {
    w.line("# Dados do banco omitidos neste arquivo (catálogo, clientes e pedidos ficam na IR JSON).");
    w.line("# Para a ida e volta completa: storhe decompile store-ir-v1.json --out loja.rhe");
    w.line();
  }

  return w.toString();
}
