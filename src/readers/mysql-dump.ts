import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import type {
  EvidenceRef,
  HumanQuestion,
  IrCategory,
  IrCoupon,
  IrCustomer,
  IrData,
  IrDataMapping,
  IrOrder,
  IrOrderItem,
  IrProduct,
  IrSku,
} from "../store-ir-v1";

/**
 * Leitor de dump MySQL (dimensão "dados").
 *
 * Parseia CREATE TABLE + INSERT de um dump (mysqldump e afins) SEM executar
 * SQL nenhum: é só leitura de texto com limites de tamanho/linhas. Mapeia
 * tabelas/colunas para entidades da Store IR por heurística PT/EN com
 * evidência (arquivo:linha) e confiança; mapeamento ambíguo vira pergunta
 * para humano e a entidade fica de fora, nunca chute silencioso.
 *
 * Minimização de PII/segredo: colunas sensíveis (senha, password, hash,
 * token, secret, api key) são descartadas na leitura — os valores nem entram
 * na IR. E-mail/documento/telefone de cliente entram porque a importação
 * precisa deles, mas relatórios/logs usam as funções de máscara daqui.
 */

export type SqlValue = string | number | boolean | null;

export interface DumpTable {
  name: string;
  columns: Array<{ name: string; type: string }>;
  rows: Array<Record<string, SqlValue>>;
  /** Linha do CREATE TABLE (ou do primeiro INSERT). */
  line: number;
  /** Linha de cada INSERT que populou a tabela. */
  insertLines: number[];
}

export interface ParsedDump {
  tables: Map<string, DumpTable>;
  rowsRead: number;
  statementsIgnored: number;
  warnings: string[];
}

export interface DumpLimits {
  maxBytes?: number;
  maxRows?: number;
  maxValueLength?: number;
}

const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
const DEFAULT_MAX_ROWS = 200_000;
const DEFAULT_MAX_VALUE_LENGTH = 100_000;

const SENSITIVE_COLUMN = /senha|password|passwd|pwd|hash|token|secret|api_?key|private_?key|remember/i;

// ---------------------------------------------------------------------------
// Máscaras (relatório/log nunca mostram PII inteira)
// ---------------------------------------------------------------------------

export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0) return "***";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return `${local.charAt(0)}***@${domain}`;
}

export function maskDocument(document: string): string {
  const digits = document.replace(/\D/g, "");
  if (digits.length <= 2) return "***";
  return `***${digits.slice(-2)}`;
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length <= 4) return "***";
  return `***${digits.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// Parser SQL (somente leitura; nada é executado)
// ---------------------------------------------------------------------------

interface Statement {
  text: string;
  line: number;
}

/** Divide o dump em statements respeitando strings e comentários. */
function splitStatements(sql: string): Statement[] {
  const statements: Statement[] = [];
  let current = "";
  let line = 1;
  let startLine = 1;
  let started = false;
  let i = 0;
  const push = (): void => {
    const text = current.trim();
    if (text) statements.push({ text, line: startLine });
    current = "";
    started = false;
  };
  while (i < sql.length) {
    const ch = sql[i] as string;
    const next = sql[i + 1] ?? "";
    if (ch === "\n") line += 1;

    // Comentários de linha: -- até o fim da linha, e # idem.
    if ((ch === "-" && next === "-" && /[\s]/.test(sql[i + 2] ?? " ")) || ch === "#") {
      while (i < sql.length && sql[i] !== "\n") i += 1;
      continue;
    }
    // Comentários de bloco, incluindo condicionais /*!40101 ... */ do mysqldump.
    if (ch === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      const chunk = end === -1 ? sql.slice(i) : sql.slice(i, end + 2);
      line += chunk.split("\n").length - 1;
      i = end === -1 ? sql.length : end + 2;
      current += " ";
      continue;
    }
    // Strings e identificadores citados: copia verbatim até fechar.
    if (ch === "'" || ch === '"' || ch === "`") {
      if (!started) {
        started = true;
        startLine = line;
      }
      let j = i + 1;
      while (j < sql.length) {
        const c = sql[j] as string;
        if (c === "\\" && ch !== "`") {
          j += 2;
          continue;
        }
        if (c === ch) {
          if (sql[j + 1] === ch) {
            j += 2;
            continue;
          }
          j += 1;
          break;
        }
        if (c === "\n") line += 1;
        j += 1;
      }
      current += sql.slice(i, j);
      i = j;
      continue;
    }
    if (ch === ";") {
      push();
      i += 1;
      continue;
    }
    if (!started && !/\s/.test(ch)) {
      started = true;
      startLine = line;
    }
    current += ch;
    i += 1;
  }
  push();
  return statements;
}

function unquoteIdentifier(raw: string): string {
  return raw.replace(/^`|`$/g, "").replace(/``/g, "`");
}

/** Divide por vírgulas de nível superior (respeita parênteses e strings). */
function splitTopLevel(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  let i = 0;
  while (i < body.length) {
    const ch = body[i] as string;
    if (ch === "'" || ch === '"' || ch === "`") {
      let j = i + 1;
      while (j < body.length) {
        const c = body[j] as string;
        if (c === "\\" && ch !== "`") {
          j += 2;
          continue;
        }
        if (c === ch) {
          if (body[j + 1] === ch) {
            j += 2;
            continue;
          }
          j += 1;
          break;
        }
        j += 1;
      }
      current += body.slice(i, j);
      i = j;
      continue;
    }
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

const NON_COLUMN_PREFIX =
  /^(primary\s+key|key|index|unique|constraint|foreign\s+key|check|fulltext|spatial)\b/i;

function parseCreateTable(stmt: Statement, tables: Map<string, DumpTable>): boolean {
  const match = stmt.text.match(
    /^create\s+table\s+(?:if\s+not\s+exists\s+)?(`[^`]+`|[A-Za-z0-9_$]+)\s*\(/i,
  );
  if (!match) return false;
  const name = unquoteIdentifier(match[1] as string);
  const open = stmt.text.indexOf("(", match[0].length - 1);
  // Corpo = até o parêntese que fecha o primeiro, respeitando strings.
  let depth = 0;
  let close = -1;
  for (let i = open; i < stmt.text.length; i += 1) {
    const ch = stmt.text[i] as string;
    if (ch === "'" || ch === '"' || ch === "`") {
      let j = i + 1;
      while (j < stmt.text.length) {
        const c = stmt.text[j] as string;
        if (c === "\\" && ch !== "`") {
          j += 2;
          continue;
        }
        if (c === ch) {
          if (stmt.text[j + 1] === ch) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      i = j;
      continue;
    }
    if (ch === "(") depth += 1;
    if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        close = i;
        break;
      }
    }
  }
  if (close === -1) return false;
  const body = stmt.text.slice(open + 1, close);
  const columns: Array<{ name: string; type: string }> = [];
  for (const part of splitTopLevel(body)) {
    if (NON_COLUMN_PREFIX.test(part)) continue;
    const colMatch = part.match(/^(`[^`]+`|[A-Za-z0-9_$]+)\s+([A-Za-z]+(?:\s*\([^)]*\))?)/);
    if (!colMatch) continue;
    columns.push({
      name: unquoteIdentifier(colMatch[1] as string),
      type: (colMatch[2] as string).replace(/\s+/g, ""),
    });
  }
  const existing = tables.get(name);
  if (existing) {
    existing.columns = columns;
    existing.line = stmt.line;
  } else {
    tables.set(name, { name, columns, rows: [], line: stmt.line, insertLines: [] });
  }
  return true;
}

class ValueParser {
  private pos = 0;
  constructor(
    private readonly text: string,
    private readonly maxValueLength: number,
  ) {}

  private skipWs(): void {
    while (this.pos < this.text.length && /\s/.test(this.text[this.pos] as string)) {
      this.pos += 1;
    }
  }

  peek(): string {
    this.skipWs();
    return this.text[this.pos] ?? "";
  }

  consume(ch: string): boolean {
    this.skipWs();
    if (this.text[this.pos] === ch) {
      this.pos += 1;
      return true;
    }
    return false;
  }

  atEnd(): boolean {
    this.skipWs();
    return this.pos >= this.text.length;
  }

  parseValue(): SqlValue {
    this.skipWs();
    const rest = this.text.slice(this.pos);
    if (rest === "") return null;

    // String com introducer de charset: _utf8mb4'...' ou X'..' / B'..'
    const introducer = rest.match(/^(?:_[A-Za-z0-9]+|[xXbB])'/);
    const quoteAt = introducer ? introducer[0].length - 1 : 0;
    const first = rest[quoteAt] as string;
    if (first === "'" || first === '"') {
      const quote = first;
      let i = quoteAt + 1;
      let value = "";
      while (i < rest.length) {
        const c = rest[i] as string;
        if (c === "\\") {
          const esc = rest[i + 1] ?? "";
          const map: Record<string, string> = {
            n: "\n",
            t: "\t",
            r: "\r",
            "0": "\0",
            b: "\b",
            Z: "\x1a",
          };
          value += map[esc] ?? esc;
          i += 2;
          continue;
        }
        if (c === quote) {
          if (rest[i + 1] === quote) {
            value += quote;
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        value += c;
        i += 1;
      }
      this.pos += i;
      if (value.length > this.maxValueLength) {
        throw new Error(
          `Valor no dump excede o limite de ${this.maxValueLength} caracteres; leitura interrompida por segurança.`,
        );
      }
      return value;
    }

    const word = rest.match(/^[^\s,()]+/);
    if (!word) {
      this.pos += 1;
      return null;
    }
    const token = word[0];
    this.pos += token.length;
    if (/^null$/i.test(token)) return null;
    if (/^true$/i.test(token)) return true;
    if (/^false$/i.test(token)) return false;
    if (/^-?\d+$/.test(token)) return Number.parseInt(token, 10);
    if (/^-?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?$/.test(token)) {
      return Number.parseFloat(token);
    }
    if (/^0x[0-9a-fA-F]+$/.test(token)) return token;
    // Função/expressão (NOW(), CURRENT_TIMESTAMP...): guarda o texto, não executa.
    if (this.peek() === "(") {
      let depth = 0;
      let expr = token;
      while (this.pos < this.text.length) {
        const c = this.text[this.pos] as string;
        expr += c;
        this.pos += 1;
        if (c === "(") depth += 1;
        if (c === ")") {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      return expr;
    }
    return token;
  }
}

function parseInsert(
  stmt: Statement,
  tables: Map<string, DumpTable>,
  limits: Required<DumpLimits>,
  state: { rowsRead: number },
  warnings: string[],
): boolean {
  const match = stmt.text.match(
    /^insert\s+(?:ignore\s+)?into\s+(`[^`]+`|[A-Za-z0-9_$]+)\s*/i,
  );
  if (!match) return false;
  const name = unquoteIdentifier(match[1] as string);
  let rest = stmt.text.slice(match[0].length);

  let columns: string[] | undefined;
  if (rest.startsWith("(")) {
    const close = rest.indexOf(")");
    if (close === -1) return false;
    columns = splitTopLevel(rest.slice(1, close)).map((c) =>
      unquoteIdentifier(c.trim()),
    );
    rest = rest.slice(close + 1).trim();
  }

  let table = tables.get(name);
  if (!table) {
    table = { name, columns: [], rows: [], line: stmt.line, insertLines: [] };
    tables.set(name, table);
  }
  if (!columns) {
    if (table.columns.length === 0) {
      warnings.push(
        `INSERT em "${name}" sem lista de colunas e sem CREATE TABLE prévio: linhas ignoradas (linha ${stmt.line}).`,
      );
      return true;
    }
    columns = table.columns.map((c) => c.name);
  }
  if (table.columns.length === 0) {
    table.columns = columns.map((c) => ({ name: c, type: "desconhecido" }));
  }

  const addRow = (values: SqlValue[]): void => {
    state.rowsRead += 1;
    if (state.rowsRead > limits.maxRows) {
      throw new Error(
        `Dump excede o limite de ${limits.maxRows} linhas; leitura interrompida por segurança.`,
      );
    }
    const row: Record<string, SqlValue> = {};
    columns?.forEach((col, idx) => {
      row[col] = values[idx] ?? null;
    });
    table.rows.push(row);
  };

  if (/^values\b/i.test(rest)) {
    const parser = new ValueParser(rest.replace(/^values\b/i, ""), limits.maxValueLength);
    while (!parser.atEnd()) {
      if (!parser.consume("(")) break;
      const values: SqlValue[] = [];
      for (;;) {
        values.push(parser.parseValue());
        if (parser.consume(",")) continue;
        break;
      }
      parser.consume(")");
      addRow(values);
      if (!parser.consume(",")) break;
    }
    table.insertLines.push(stmt.line);
    return true;
  }

  if (/^set\b/i.test(rest)) {
    const assignments = splitTopLevel(rest.replace(/^set\b/i, ""));
    const values: SqlValue[] = [];
    const cols: string[] = [];
    for (const assignment of assignments) {
      const eq = assignment.indexOf("=");
      if (eq === -1) continue;
      cols.push(unquoteIdentifier(assignment.slice(0, eq).trim()));
      values.push(new ValueParser(assignment.slice(eq + 1), limits.maxValueLength).parseValue());
    }
    columns = cols;
    addRow(values);
    table.insertLines.push(stmt.line);
    return true;
  }

  warnings.push(`INSERT em "${name}" em formato não suportado (linha ${stmt.line}): ignorado.`);
  return true;
}

export function parseMysqlDump(sql: string, limits: DumpLimits = {}): ParsedDump {
  const resolved: Required<DumpLimits> = {
    maxBytes: limits.maxBytes ?? DEFAULT_MAX_BYTES,
    maxRows: limits.maxRows ?? DEFAULT_MAX_ROWS,
    maxValueLength: limits.maxValueLength ?? DEFAULT_MAX_VALUE_LENGTH,
  };
  if (Buffer.byteLength(sql, "utf8") > resolved.maxBytes) {
    throw new Error(
      `Dump excede o limite de ${resolved.maxBytes} bytes; leitura recusada por segurança.`,
    );
  }
  const tables = new Map<string, DumpTable>();
  const warnings: string[] = [];
  const state = { rowsRead: 0 };
  let statementsIgnored = 0;
  for (const stmt of splitStatements(sql)) {
    if (/^create\s+table\b/i.test(stmt.text)) {
      if (!parseCreateTable(stmt, tables)) statementsIgnored += 1;
    } else if (/^insert\b/i.test(stmt.text)) {
      if (!parseInsert(stmt, tables, resolved, state, warnings)) statementsIgnored += 1;
    } else {
      // SET, LOCK TABLES, USE, DROP, ALTER, CREATE INDEX...: ignorados, nunca executados.
      statementsIgnored += 1;
    }
  }
  return { tables, rowsRead: state.rowsRead, statementsIgnored, warnings };
}

// ---------------------------------------------------------------------------
// Mapeamento heurístico tabela/coluna → entidade da IR
// ---------------------------------------------------------------------------

interface EntitySpec {
  entity: string;
  tableAliases: string[];
  /** campo da IR → nomes de coluna aceitos (ordem de preferência) */
  fields: Record<string, string[]>;
  required: string[];
}

const ENTITY_SPECS: EntitySpec[] = [
  {
    entity: "categories",
    tableAliases: ["categorias", "categories", "departamentos", "departments", "category"],
    fields: {
      id: ["id"],
      name: ["nome", "name", "titulo", "title"],
      slug: ["slug", "url", "handle"],
      parentId: ["categoria_pai_id", "parent_id", "pai_id"],
    },
    required: ["id", "name"],
  },
  {
    entity: "products",
    tableAliases: ["produtos", "products", "produto", "product", "itens_catalogo"],
    fields: {
      id: ["id"],
      name: ["nome", "name", "titulo", "title"],
      slug: ["slug", "url", "handle"],
      description: ["descricao", "description", "detalhes"],
      categoryId: ["categoria_id", "category_id", "departamento_id"],
      price: ["preco", "price", "valor", "preco_venda"],
      pricePromo: ["preco_promocional", "sale_price", "preco_promo", "promotional_price"],
      stock: ["estoque", "stock", "quantidade_estoque", "inventory"],
      image: ["imagem", "image", "foto", "image_url"],
    },
    required: ["id", "name", "price"],
  },
  {
    entity: "skus",
    tableAliases: [
      "produto_variacoes",
      "variacoes",
      "variations",
      "product_variations",
      "skus",
      "produto_skus",
    ],
    fields: {
      id: ["id"],
      productId: ["produto_id", "product_id"],
      name: ["nome", "name", "variacao", "variation", "titulo"],
      refId: ["sku", "ref_id", "codigo", "code", "referencia"],
      price: ["preco", "price", "valor"],
      stock: ["estoque", "stock", "quantidade"],
    },
    required: ["id", "productId"],
  },
  {
    entity: "customers",
    tableAliases: ["clientes", "customers", "cliente", "customer", "compradores"],
    fields: {
      id: ["id"],
      name: ["nome", "name", "razao_social"],
      email: ["email", "e_mail"],
      document: ["documento", "cpf", "cnpj", "document", "cpf_cnpj"],
      phone: ["telefone", "phone", "celular", "whatsapp"],
    },
    required: ["id", "email"],
  },
  {
    entity: "coupons",
    tableAliases: ["cupons", "coupons", "cupom", "coupon", "promocoes", "promotions"],
    fields: {
      id: ["id"],
      code: ["codigo", "code", "cupom"],
      percent: ["desconto_percentual", "percentual", "percent", "discount_percent"],
      amount: ["desconto_valor", "valor_desconto", "amount", "discount_amount"],
      expiresAt: ["validade", "expires_at", "expira_em", "valid_until"],
    },
    required: ["id", "code"],
  },
  {
    entity: "orders",
    tableAliases: ["pedidos", "orders", "pedido", "order", "vendas", "sales"],
    fields: {
      id: ["id"],
      customerId: ["cliente_id", "customer_id", "user_id", "usuario_id"],
      status: ["status", "situacao", "state"],
      total: ["total", "valor_total", "grand_total", "amount"],
      discount: ["desconto", "discount", "valor_desconto"],
      shipping: ["frete", "shipping", "valor_frete", "shipping_value"],
      createdAt: ["created_at", "criado_em", "data_pedido", "ordered_at"],
    },
    required: ["id", "total"],
  },
  {
    entity: "orderItems",
    tableAliases: [
      "pedido_itens",
      "order_items",
      "itens_pedido",
      "pedidos_itens",
      "order_item",
    ],
    fields: {
      id: ["id"],
      orderId: ["pedido_id", "order_id", "venda_id"],
      productId: ["produto_id", "product_id"],
      skuId: ["variacao_id", "sku_id", "variation_id"],
      name: ["nome", "name", "produto_nome", "descricao"],
      quantity: ["quantidade", "quantity", "qty", "qtd"],
      unitPrice: ["preco_unitario", "unit_price", "preco", "price", "valor_unitario"],
    },
    required: ["id", "orderId", "quantity", "unitPrice"],
  },
];

function normalizeName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

interface TableCandidate {
  table: DumpTable;
  score: number;
  columns: Record<string, string>;
}

function scoreTable(spec: EntitySpec, table: DumpTable): TableCandidate | undefined {
  const tableName = normalizeName(table.name);
  let score = 0;
  if (spec.tableAliases.includes(tableName)) {
    score = 0.9;
  } else if (
    spec.tableAliases.some(
      (alias) => tableName.split("_").includes(alias) || tableName.endsWith(`_${alias}`),
    )
  ) {
    score = 0.7;
  } else if (spec.entity === "customers" && (tableName === "users" || tableName === "usuarios")) {
    // users pode ser cliente ou admin: mapeia com confiança baixa + pergunta.
    score = 0.6;
  } else {
    return undefined;
  }
  const available = new Map(table.columns.map((c) => [normalizeName(c.name), c.name]));
  const columns: Record<string, string> = {};
  for (const [field, synonyms] of Object.entries(spec.fields)) {
    for (const synonym of synonyms) {
      const found = available.get(synonym);
      if (found && !SENSITIVE_COLUMN.test(found)) {
        columns[field] = found;
        break;
      }
    }
  }
  const requiredFound = spec.required.filter((f) => columns[f]).length;
  if (requiredFound < spec.required.length) return undefined;
  const coverage = Object.keys(columns).length / Object.keys(spec.fields).length;
  score = Math.min(0.98, score + coverage * 0.08);
  return { table, score, columns };
}

function toStringValue(value: SqlValue | undefined): string | undefined {
  if (value === null || value === undefined) return undefined;
  return String(value);
}

function toNumberValue(value: SqlValue | undefined): number | undefined {
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export interface DumpReadResult {
  data: IrData;
  questions: HumanQuestion[];
}

export function mapDumpToIr(parsed: ParsedDump, fileLabel: string): DumpReadResult {
  const questions: HumanQuestion[] = [];
  const warnings: string[] = [...parsed.warnings];
  const mappings: IrDataMapping[] = [];

  const droppedSensitiveColumns: string[] = [];
  for (const table of parsed.tables.values()) {
    for (const column of table.columns) {
      if (SENSITIVE_COLUMN.test(column.name)) {
        droppedSensitiveColumns.push(`${table.name}.${column.name}`);
      }
    }
  }

  const chosen = new Map<string, TableCandidate>();
  const usedTables = new Set<string>();
  for (const spec of ENTITY_SPECS) {
    const candidates = [...parsed.tables.values()]
      .filter((t) => !usedTables.has(t.name))
      .map((t) => scoreTable(spec, t))
      .filter((c): c is TableCandidate => c !== undefined)
      .sort((a, b) => b.score - a.score);
    const top = candidates[0];
    if (!top) continue;
    const second = candidates[1];
    const evidence: EvidenceRef[] = [
      {
        file: fileLabel,
        line: top.table.line,
        detail: `Tabela "${top.table.name}" candidata a ${spec.entity} (score ${top.score.toFixed(2)})`,
      },
    ];
    if (second && top.score - second.score < 0.05) {
      questions.push({
        id: `data:ambiguo-${spec.entity}`,
        topic: `data:${spec.entity}`,
        question:
          `Qual tabela guarda ${spec.entity}: "${top.table.name}" ou "${second.table.name}"? ` +
          "As duas parecem servir; a entidade ficou fora da IR até a decisão.",
        reason: "Mapeamento ambíguo de tabela no dump; importar a errada migra dado errado.",
        confidence: top.score,
        evidence: [
          ...evidence,
          {
            file: fileLabel,
            line: second.table.line,
            detail: `Tabela "${second.table.name}" também candidata (score ${second.score.toFixed(2)})`,
          },
        ],
      });
      continue;
    }
    if (top.score < 0.75) {
      questions.push({
        id: `data:confianca-${spec.entity}`,
        topic: `data:${spec.entity}`,
        question:
          `A tabela "${top.table.name}" foi mapeada para ${spec.entity} com confiança ` +
          `${top.score.toFixed(2)}. Confirma que é isso mesmo (e não, por exemplo, usuários do admin)?`,
        reason: "Nome de tabela genérico; confirmação humana evita migrar a base errada.",
        confidence: top.score,
        evidence,
      });
    }
    chosen.set(spec.entity, top);
    usedTables.add(top.table.name);
    mappings.push({
      entity: spec.entity,
      table: top.table.name,
      columns: top.columns,
      confidence: Number(top.score.toFixed(2)),
      evidence,
    });
  }

  const rowsOf = (entity: string): Array<{ row: Record<string, SqlValue>; candidate: TableCandidate }> => {
    const candidate = chosen.get(entity);
    if (!candidate) return [];
    return candidate.table.rows.map((row) => ({ row, candidate }));
  };
  const field = (
    row: Record<string, SqlValue>,
    candidate: TableCandidate,
    name: string,
  ): SqlValue | undefined => {
    const column = candidate.columns[name];
    return column ? row[column] : undefined;
  };
  const evidenceOf = (candidate: TableCandidate, entity: string, id: string): EvidenceRef[] => [
    {
      file: fileLabel,
      line: candidate.table.insertLines[0] ?? candidate.table.line,
      detail: `${entity} id=${id} lido de "${candidate.table.name}"`,
    },
  ];

  const categories: IrCategory[] = [];
  for (const { row, candidate } of rowsOf("categories")) {
    const id = toStringValue(field(row, candidate, "id"));
    const name = toStringValue(field(row, candidate, "name"));
    if (!id || !name) continue;
    const slug = toStringValue(field(row, candidate, "slug"));
    const parentId = toStringValue(field(row, candidate, "parentId"));
    categories.push({
      id,
      name,
      ...(slug ? { slug } : {}),
      ...(parentId ? { parentId } : {}),
      confidence: candidate.score,
      evidence: evidenceOf(candidate, "categoria", id),
    });
  }

  const products: IrProduct[] = [];
  for (const { row, candidate } of rowsOf("products")) {
    const id = toStringValue(field(row, candidate, "id"));
    const name = toStringValue(field(row, candidate, "name"));
    const price = toNumberValue(field(row, candidate, "price"));
    if (!id || !name || price === undefined) {
      warnings.push(`Produto sem id/nome/preço válido em "${candidate.table.name}": linha ignorada.`);
      continue;
    }
    const slug = toStringValue(field(row, candidate, "slug"));
    const description = toStringValue(field(row, candidate, "description"));
    const categoryId = toStringValue(field(row, candidate, "categoryId"));
    const pricePromo = toNumberValue(field(row, candidate, "pricePromo"));
    const image = toStringValue(field(row, candidate, "image"));
    products.push({
      id,
      name,
      ...(slug ? { slug } : {}),
      ...(description ? { description } : {}),
      ...(categoryId ? { categoryId } : {}),
      price,
      ...(pricePromo !== undefined ? { pricePromo } : {}),
      stock: toNumberValue(field(row, candidate, "stock")) ?? 0,
      ...(image ? { image } : {}),
      confidence: candidate.score,
      evidence: evidenceOf(candidate, "produto", id),
    });
  }

  const skus: IrSku[] = [];
  for (const { row, candidate } of rowsOf("skus")) {
    const id = toStringValue(field(row, candidate, "id"));
    const productId = toStringValue(field(row, candidate, "productId"));
    if (!id || !productId) continue;
    const name = toStringValue(field(row, candidate, "name")) ?? `Variação ${id}`;
    const refId = toStringValue(field(row, candidate, "refId"));
    const price = toNumberValue(field(row, candidate, "price"));
    const stock = toNumberValue(field(row, candidate, "stock"));
    skus.push({
      id,
      productId,
      name,
      ...(refId ? { refId } : {}),
      ...(price !== undefined ? { price } : {}),
      ...(stock !== undefined ? { stock } : {}),
      synthesized: false,
      confidence: candidate.score,
      evidence: evidenceOf(candidate, "sku", id),
    });
  }
  // Produto sem variação ganha SKU único sintetizado (destino exige SKU).
  const productsWithSku = new Set(skus.map((s) => s.productId));
  for (const product of products) {
    if (productsWithSku.has(product.id)) continue;
    skus.push({
      id: `produto-${product.id}`,
      productId: product.id,
      name: product.name,
      ...(product.slug ? { refId: product.slug } : {}),
      price: product.pricePromo ?? product.price,
      stock: product.stock,
      synthesized: true,
      confidence: 0.8,
      evidence: product.evidence,
    });
  }

  const customers: IrCustomer[] = [];
  for (const { row, candidate } of rowsOf("customers")) {
    const id = toStringValue(field(row, candidate, "id"));
    const email = toStringValue(field(row, candidate, "email"));
    if (!id || !email) continue;
    const name = toStringValue(field(row, candidate, "name")) ?? email;
    const document = toStringValue(field(row, candidate, "document"));
    const phone = toStringValue(field(row, candidate, "phone"));
    customers.push({
      id,
      name,
      email,
      ...(document ? { document } : {}),
      ...(phone ? { phone } : {}),
      confidence: candidate.score,
      evidence: evidenceOf(candidate, "cliente", id),
    });
  }

  const coupons: IrCoupon[] = [];
  for (const { row, candidate } of rowsOf("coupons")) {
    const id = toStringValue(field(row, candidate, "id"));
    const code = toStringValue(field(row, candidate, "code"));
    if (!id || !code) continue;
    const percent = toNumberValue(field(row, candidate, "percent"));
    const amount = toNumberValue(field(row, candidate, "amount"));
    const expiresAt = toStringValue(field(row, candidate, "expiresAt"));
    coupons.push({
      id,
      code,
      ...(percent !== undefined ? { percent } : {}),
      ...(amount !== undefined ? { amount } : {}),
      ...(expiresAt ? { expiresAt } : {}),
      confidence: candidate.score,
      evidence: evidenceOf(candidate, "cupom", id),
    });
  }

  const itemsByOrder = new Map<string, IrOrderItem[]>();
  for (const { row, candidate } of rowsOf("orderItems")) {
    const id = toStringValue(field(row, candidate, "id"));
    const orderId = toStringValue(field(row, candidate, "orderId"));
    const quantity = toNumberValue(field(row, candidate, "quantity"));
    const unitPrice = toNumberValue(field(row, candidate, "unitPrice"));
    if (!id || !orderId || quantity === undefined || unitPrice === undefined) continue;
    const productId = toStringValue(field(row, candidate, "productId"));
    const skuId = toStringValue(field(row, candidate, "skuId"));
    const name = toStringValue(field(row, candidate, "name"));
    const item: IrOrderItem = {
      id,
      orderId,
      ...(productId ? { productId } : {}),
      ...(skuId ? { skuId } : {}),
      ...(name ? { name } : {}),
      quantity,
      unitPrice,
    };
    const list = itemsByOrder.get(orderId) ?? [];
    list.push(item);
    itemsByOrder.set(orderId, list);
  }

  const orders: IrOrder[] = [];
  for (const { row, candidate } of rowsOf("orders")) {
    const id = toStringValue(field(row, candidate, "id"));
    const total = toNumberValue(field(row, candidate, "total"));
    if (!id || total === undefined) continue;
    const customerId = toStringValue(field(row, candidate, "customerId"));
    const createdAt = toStringValue(field(row, candidate, "createdAt"));
    orders.push({
      id,
      ...(customerId ? { customerId } : {}),
      status: toStringValue(field(row, candidate, "status")) ?? "desconhecido",
      total,
      discount: toNumberValue(field(row, candidate, "discount")) ?? 0,
      shipping: toNumberValue(field(row, candidate, "shipping")) ?? 0,
      ...(createdAt ? { createdAt } : {}),
      items: itemsByOrder.get(id) ?? [],
      confidence: candidate.score,
      evidence: evidenceOf(candidate, "pedido", id),
    });
  }

  const data: IrData = {
    source: {
      file: fileLabel,
      tablesFound: parsed.tables.size,
      rowsRead: parsed.rowsRead,
      droppedSensitiveColumns,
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
      orderItems: orders.reduce((sum, o) => sum + o.items.length, 0),
    },
    warnings,
  };
  return { data, questions };
}

/** Lê o arquivo de dump do disco (com limite) e devolve dados + perguntas. */
export function readDumpFile(path: string, limits: DumpLimits = {}): DumpReadResult {
  const maxBytes = limits.maxBytes ?? DEFAULT_MAX_BYTES;
  const size = statSync(path).size;
  if (size > maxBytes) {
    throw new Error(
      `Dump excede o limite de ${maxBytes} bytes (${size} bytes); leitura recusada por segurança.`,
    );
  }
  const sql = readFileSync(path, "utf8");
  const parsed = parseMysqlDump(sql, limits);
  return mapDumpToIr(parsed, basename(path));
}
