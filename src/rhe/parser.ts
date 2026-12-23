/**
 * Linguagem .rhe — lexer + parser descendente recursivo (zero dependência).
 *
 * A .rhe é a forma legível e editável da Store IR: declarativa, sem loops
 * nem funções por desenho. Este arquivo só reconhece a sintaxe e produz a
 * AST genérica (declarações com atributos/blocos); o significado de cada
 * bloco, os tipos e a geração da IR ficam em compile.ts.
 */

export interface SourcePos {
  line: number;
  column: number;
}

export class RheError extends Error {
  readonly line: number;
  readonly column: number;
  readonly snippet: string;

  constructor(message: string, source: string, pos: SourcePos) {
    const lines = source.split("\n");
    const text = lines[pos.line - 1] ?? "";
    const snippet = `${text}\n${" ".repeat(Math.max(0, pos.column - 1))}^`;
    super(`${message} (linha ${pos.line}, coluna ${pos.column})\n${snippet}`);
    this.name = "RheError";
    this.line = pos.line;
    this.column = pos.column;
    this.snippet = snippet;
  }
}

export type RheValue =
  | { kind: "string"; value: string; pos: SourcePos }
  | { kind: "number"; value: number; percent: boolean; pos: SourcePos }
  | { kind: "boolean"; value: boolean; pos: SourcePos }
  | { kind: "ident"; value: string; pos: SourcePos }
  | { kind: "null"; pos: SourcePos }
  | { kind: "list"; items: RheValue[]; pos: SourcePos };

export type RheExpr =
  | { kind: "or"; left: RheExpr; right: RheExpr; pos: SourcePos }
  | { kind: "and"; left: RheExpr; right: RheExpr; pos: SourcePos }
  | { kind: "not"; expr: RheExpr; pos: SourcePos }
  | {
      kind: "compare";
      field: string;
      op: "==" | "!=" | ">=" | "<=" | ">" | "<";
      value: RheValue;
      pos: SourcePos;
    }
  | { kind: "field"; field: string; pos: SourcePos };

export interface RheStmt {
  /** Palavra inicial: atributo (currency), bloco (section), when/then… */
  key: string;
  /** Nome opcional do bloco (section hero) ou valores do atributo. */
  name?: string;
  label?: string;
  values: RheValue[];
  body?: RheStmt[];
  expr?: RheExpr;
  pos: SourcePos;
}

export interface RheFile {
  version: number;
  declarations: RheStmt[];
}

// ---------------------------------------------------------------- lexer

type TokenKind = "ident" | "string" | "number" | "symbol" | "eof";

interface Token {
  kind: TokenKind;
  text: string;
  value?: string | number;
  percent?: boolean;
  pos: SourcePos;
}

const SYMBOLS = ["->", "==", "!=", ">=", "<=", "{", "}", "[", "]", "(", ")", ",", "=", ">", "<"];

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let lineStart = 0;
  const pos = (): SourcePos => ({ line, column: i - lineStart + 1 });

  while (i < source.length) {
    const ch = source[i] as string;
    if (ch === "\n") {
      line += 1;
      i += 1;
      lineStart = i;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r") {
      i += 1;
      continue;
    }
    if (ch === "#") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    const start = pos();
    if (ch === '"') {
      i += 1;
      let value = "";
      let closed = false;
      while (i < source.length) {
        const c = source[i] as string;
        if (c === '"') {
          closed = true;
          i += 1;
          break;
        }
        if (c === "\n") break;
        if (c === "\\") {
          const next = source[i + 1];
          if (next === "n") value += "\n";
          else if (next === "t") value += "\t";
          else if (next === '"') value += '"';
          else if (next === "\\") value += "\\";
          else throw new RheError(`Escape inválido "\\${next ?? ""}" em texto`, source, pos());
          i += 2;
          continue;
        }
        value += c;
        i += 1;
      }
      if (!closed) throw new RheError("Texto sem aspas de fechamento", source, start);
      tokens.push({ kind: "string", text: value, value, pos: start });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "-" && /[0-9]/.test(source[i + 1] ?? ""))) {
      const match = /^-?[0-9]+(?:\.[0-9]+)?/.exec(source.slice(i));
      const text = match?.[0] ?? ch;
      i += text.length;
      const percent = source[i] === "%";
      if (percent) i += 1;
      tokens.push({ kind: "number", text, value: Number(text), percent, pos: start });
      continue;
    }
    const symbol = SYMBOLS.find((s) => source.startsWith(s, i));
    if (symbol) {
      tokens.push({ kind: "symbol", text: symbol, pos: start });
      i += symbol.length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      // Identificadores aceitam hífen, ponto e barra internos quando seguidos
      // de letra/dígito: generated-section, cart.subtotal, pt-BR, app/Services.
      const match = /^[A-Za-z_][A-Za-z0-9_]*(?:[-./][A-Za-z0-9_]+)*/.exec(source.slice(i));
      const text = match?.[0] ?? ch;
      tokens.push({ kind: "ident", text, value: text, pos: start });
      i += text.length;
      continue;
    }
    throw new RheError(`Caractere inesperado "${ch}"`, source, start);
  }
  tokens.push({ kind: "eof", text: "", pos: pos() });
  return tokens;
}

/** Palavras que iniciam instrução; nunca são valor solto de atributo. */
const STMT_KEYWORDS = new Set([
  "id", "kind", "class", "semantic-kind", "title", "vtex", "confidence", "evidence",
  "when", "then", "condition-type", "condition", "effect-type", "effect",
  "currency", "locale", "project", "languages", "frameworks", "files-scanned",
  "files-skipped", "readers", "warning", "generated-at",
  "type", "view", "route-name", "layout", "meta", "h1", "rationale", "analytics",
  "section", "interaction", "headings", "texts", "includes", "reuse", "reuse-note",
  "description", "action", "method", "fields",
  "color", "font", "radius", "spacing", "breakpoint", "css",
  "name", "category", "config", "topic", "ask", "reason", "note", "page",
  "controller", "action-name", "area", "table", "inferred", "fillable", "cast",
  "relationship", "column", "nullable", "unique", "default", "visibility",
  "params", "returns", "signals", "entry", "source-kind", "source-id",
  "target-kind", "target-id", "strategy",
  "source-file", "tables", "rows", "dropped", "mapping", "entity", "columns",
  "slug", "parent", "price", "price-promo", "stock", "image", "ref", "synthesized", "email", "document", "phone", "expires", "shipping",
  "created-at", "quantity", "unit-price", "sku",
]);

// ---------------------------------------------------------------- parser

class Parser {
  private index = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly source: string,
  ) {}

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.index + offset, this.tokens.length - 1)] as Token;
  }

  private next(): Token {
    const token = this.peek();
    if (token.kind !== "eof") this.index += 1;
    return token;
  }

  private error(message: string, token: Token = this.peek()): never {
    throw new RheError(message, this.source, token.pos);
  }

  private isSymbol(text: string, offset = 0): boolean {
    const token = this.peek(offset);
    return token.kind === "symbol" && token.text === text;
  }

  private expectSymbol(text: string, context: string): Token {
    if (!this.isSymbol(text)) {
      this.error(`Esperado "${text}" ${context}, encontrado "${this.peek().text || "fim do arquivo"}"`);
    }
    return this.next();
  }

  parseFile(): RheFile {
    const head = this.next();
    if (head.kind !== "ident" || head.text !== "rhe") {
      this.error('Arquivo .rhe deve começar com o cabeçalho de versão, ex.: "rhe 1"', head);
    }
    const versionToken = this.next();
    if (versionToken.kind !== "number" || !Number.isInteger(versionToken.value)) {
      this.error('Cabeçalho deve ser "rhe 1" (versão inteira da linguagem)', versionToken);
    }
    const declarations: RheStmt[] = [];
    while (this.peek().kind !== "eof") {
      declarations.push(this.parseStatement(true));
    }
    return { version: versionToken.value as number, declarations };
  }

  /**
   * Declaração ou atributo: palavra inicial, seguida de nome/texto opcionais
   * e de um bloco { ... } ou de valores até o fim da linha lógica. Como a
   * linguagem não usa separador, o parser consome valores enquanto o próximo
   * token não puder iniciar uma nova instrução conhecida — na prática, os
   * atributos têm aridade definida na camada semântica, então aqui lemos
   * valores até "}", "{" ou uma palavra na mesma linha que seja conhecida
   * como início de instrução apenas quando ela vem após pelo menos um valor
   * e está em outra linha. Para manter a gramática simples e previsível,
   * atributos ocupam uma linha: valores só são consumidos na mesma linha
   * da palavra inicial (listas e blocos podem quebrar linhas).
   */
  private parseStatement(topLevel: boolean): RheStmt {
    const head = this.next();
    if (head.kind !== "ident") {
      this.error(`Esperado nome de bloco ou atributo, encontrado "${head.text || "fim do arquivo"}"`, head);
    }
    const stmt: RheStmt = { key: head.text, values: [], pos: head.pos };

    if (head.text === "when" && !topLevel) {
      stmt.expr = this.parseExpr();
      return stmt;
    }
    if (head.text === "redirect" && topLevel) {
      const from = this.next();
      if (from.kind !== "string") this.error('Redirect deve ser: redirect "/origem" -> "/destino" 301', from);
      this.expectSymbol("->", "no redirect");
      const to = this.next();
      if (to.kind !== "string") this.error("Destino do redirect deve ser um caminho entre aspas", to);
      const status = this.next();
      if (status.kind !== "number") this.error("Redirect precisa do status HTTP (ex.: 301)", status);
      stmt.values = [
        { kind: "string", value: from.value as string, pos: from.pos },
        { kind: "string", value: to.value as string, pos: to.pos },
        { kind: "number", value: status.value as number, percent: false, pos: status.pos },
      ];
      if (this.isSymbol("{")) stmt.body = this.parseBody();
      return stmt;
    }

    // Nome opcional do bloco: section hero { }, page home "/" { },
    // store "Mini Loja" { }, route GET "/produtos" { }
    const after = this.peek();
    const afterNext = this.peek(1);
    if (
      (after.kind === "ident" || after.kind === "string") &&
      after.pos.line === head.pos.line &&
      (this.isSymbol("{", 1) ||
        ((afterNext.kind === "string" || afterNext.kind === "ident") &&
          afterNext.pos.line === head.pos.line &&
          this.isSymbol("{", 2)))
    ) {
      const nameToken = this.next();
      if (nameToken.kind === "string") stmt.label = nameToken.value as string;
      else stmt.name = nameToken.text;
      if (this.peek().kind === "string" && this.isSymbol("{", 1)) {
        stmt.label = this.next().value as string;
      } else if (this.peek().kind === "ident" && this.isSymbol("{", 1)) {
        // column id bigint { ... }: nome + tipo antes do bloco.
        stmt.label = this.next().text;
      }
    }

    if (this.isSymbol("{")) {
      stmt.body = this.parseBody();
      return stmt;
    }

    // Atributo: valores na mesma linha da palavra inicial, parando antes de
    // uma palavra conhecida de instrução (permite blocos de uma linha só:
    // store "Mini" { currency BRL locale pt-BR }).
    while (
      this.peek().kind !== "eof" &&
      !this.isSymbol("}") &&
      !this.isSymbol("{") &&
      this.peek().pos.line === head.pos.line
    ) {
      const next = this.peek();
      if (stmt.values.length > 0 && next.kind === "ident" && STMT_KEYWORDS.has(next.text)) break;
      if (this.isSymbol(",")) {
        this.next();
        continue;
      }
      stmt.values.push(this.parseValue());
    }
    if (this.isSymbol("{")) stmt.body = this.parseBody();
    return stmt;
  }

  private parseBody(): RheStmt[] {
    this.expectSymbol("{", "para abrir o bloco");
    const body: RheStmt[] = [];
    while (!this.isSymbol("}")) {
      if (this.peek().kind === "eof") this.error('Bloco sem "}" de fechamento');
      body.push(this.parseStatement(false));
    }
    this.next();
    return body;
  }

  private parseValue(): RheValue {
    const token = this.next();
    if (token.kind === "string") return { kind: "string", value: token.value as string, pos: token.pos };
    if (token.kind === "number") {
      return { kind: "number", value: token.value as number, percent: token.percent ?? false, pos: token.pos };
    }
    if (token.kind === "ident") {
      if (token.text === "true" || token.text === "false") {
        return { kind: "boolean", value: token.text === "true", pos: token.pos };
      }
      if (token.text === "null") return { kind: "null", pos: token.pos };
      return { kind: "ident", value: token.text, pos: token.pos };
    }
    if (token.kind === "symbol" && token.text === "[") {
      const items: RheValue[] = [];
      while (!this.isSymbol("]")) {
        if (this.peek().kind === "eof") this.error('Lista sem "]" de fechamento', token);
        if (this.isSymbol(",")) {
          this.next();
          continue;
        }
        items.push(this.parseValue());
      }
      this.next();
      return { kind: "list", items, pos: token.pos };
    }
    // Sinal de igual solto é aceito como separador decorativo (then shipping = 0
    // é tratado na semântica; aqui ele vira valor ident "=").
    if (token.kind === "symbol" && token.text === "=") {
      return { kind: "ident", value: "=", pos: token.pos };
    }
    this.error(`Valor inesperado "${token.text}"`, token);
  }

  // Expressões de condição: or > and > not > comparação/campo.
  private parseExpr(): RheExpr {
    return this.parseOr();
  }

  private parseOr(): RheExpr {
    let left = this.parseAnd();
    while (this.peek().kind === "ident" && this.peek().text === "or") {
      const op = this.next();
      left = { kind: "or", left, right: this.parseAnd(), pos: op.pos };
    }
    return left;
  }

  private parseAnd(): RheExpr {
    let left = this.parseUnary();
    while (this.peek().kind === "ident" && this.peek().text === "and") {
      const op = this.next();
      left = { kind: "and", left, right: this.parseUnary(), pos: op.pos };
    }
    return left;
  }

  private parseUnary(): RheExpr {
    const token = this.peek();
    if (token.kind === "ident" && token.text === "not") {
      this.next();
      return { kind: "not", expr: this.parseUnary(), pos: token.pos };
    }
    if (this.isSymbol("(")) {
      this.next();
      const expr = this.parseExpr();
      this.expectSymbol(")", "para fechar a condição entre parênteses");
      return expr;
    }
    const field = this.next();
    if (field.kind !== "ident") {
      this.error("Condição deve começar com um campo, ex.: cart.subtotal >= 299.00", field);
    }
    const op = this.peek();
    if (op.kind === "symbol" && ["==", "!=", ">=", "<=", ">", "<"].includes(op.text)) {
      this.next();
      const value = this.parseValue();
      return {
        kind: "compare",
        field: field.text,
        op: op.text as "==" | "!=" | ">=" | "<=" | ">" | "<",
        value,
        pos: field.pos,
      };
    }
    return { kind: "field", field: field.text, pos: field.pos };
  }
}

export function parseRhe(source: string): RheFile {
  return new Parser(tokenize(source), source).parseFile();
}

/** Texto canônico de uma expressão (usado na IR e no descompilador). */
export function exprToString(expr: RheExpr): string {
  switch (expr.kind) {
    case "or":
      return `${exprToString(expr.left)} or ${exprToString(expr.right)}`;
    case "and":
      return `${exprToString(expr.left)} and ${exprToString(expr.right)}`;
    case "not":
      return `not ${exprToString(expr.expr)}`;
    case "field":
      return expr.field;
    case "compare":
      return `${expr.field} ${expr.op} ${valueToString(expr.value)}`;
  }
}

export function valueToString(value: RheValue): string {
  switch (value.kind) {
    case "string":
      return JSON.stringify(value.value);
    case "number":
      return `${formatNumber(value.value)}${value.percent ? "%" : ""}`;
    case "boolean":
      return value.value ? "true" : "false";
    case "ident":
      return value.value;
    case "null":
      return "null";
    case "list":
      return `[${value.items.map(valueToString).join(", ")}]`;
  }
}

export function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(value);
}
