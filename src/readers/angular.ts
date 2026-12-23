import type { ScannedFile } from "../scanner";
import type { HumanQuestion, IrIntegration, PageType } from "../store-ir-v1";
import { lineAt, slugify, type ReaderContext, type ReaderFragment, type StoreReader } from "./sdk";
import {
  analyticsEventsOf,
  componentSectionName,
  detectFrontendIntegrations,
  finalizeFrontendPages,
  headingsOf,
  packageDeps,
  pageTypeFromUrlOrName,
  parseDesignTokens,
  semanticSectionDrafts,
  stripMarkup,
  type FrontendPageDraft,
  type FrontendSectionDraft,
} from "./frontend-shared";

/**
 * Leitor de frontend Angular (TypeScript determinístico).
 *
 * Não traduz Angular para React: extrai a especificação da experiência —
 * páginas a partir das rotas (RouterModule/provideRouter/*.routes.ts),
 * componentes usados nos templates como seções, blocos semânticos inline,
 * conteúdo, interações, SEO (Title/Meta), tokens SCSS/CSS, integrações e
 * analytics — para a Store IR. O gerador FastStore reconstrói a vitrine a
 * partir dela; por isso nenhum componente Angular é candidateReuse.
 *
 * Heurística textual estruturada (decorators, arrays de rota e templates
 * resolvidos por caminho), sem AST completo, sem executar código do cliente
 * e sem ler .env (o scanner já garante isso). Evidência arquivo:linha e
 * confiança por item; ambiguidade real vira pergunta para humano.
 */

// ---------------------------------------------------------------------------
// Utilidades de texto/caminho
// ---------------------------------------------------------------------------

function dirname(path: string): string {
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(0, i) : "";
}

function normalizePath(path: string): string {
  const parts: string[] = [];
  for (const part of path.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

/** Resolve um caminho relativo (templateUrl/import) a partir do arquivo. */
function resolveRelative(fromFile: string, spec: string): string {
  const clean = spec.split("#")[0] ?? spec;
  if (clean.startsWith("/")) return normalizePath(clean.slice(1));
  if (clean.startsWith("src/")) return normalizePath(clean);
  const base = dirname(fromFile);
  return normalizePath(base ? `${base}/${clean}` : clean);
}

function pascalCase(value: string): string {
  return value
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

/** Índice do fechamento que casa com o abre em `openIndex` (-1 se não casa). */
function findMatching(content: string, openIndex: number, open: string, close: string): number {
  let depth = 0;
  let i = openIndex;
  while (i < content.length) {
    const ch = content[i] ?? "";
    const next = content[i + 1] ?? "";
    if (ch === "/" && next === "/") {
      const nl = content.indexOf("\n", i);
      i = nl < 0 ? content.length : nl + 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = content.indexOf("*/", i + 2);
      i = end < 0 ? content.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      i += 1;
      while (i < content.length) {
        if (content[i] === "\\") i += 2;
        else if (content[i] === ch) {
          i += 1;
          break;
        } else i += 1;
      }
      continue;
    }
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

interface LiteralValue {
  value: string;
  /** Índice do conteúdo (sem aspas) dentro do texto analisado. */
  contentIndex: number;
}

/** Literal de string no início do valor; template com ${} não é literal. */
function stringLiteral(valueText: string): LiteralValue | undefined {
  const m = /^\s*(['"`])((?:\\.|(?!\1)[\s\S])*)\1/.exec(valueText);
  if (!m || m[2] === undefined) return undefined;
  if (m[1] === "`" && m[2].includes("${")) return undefined;
  const quoteIndex = valueText.indexOf(m[1] ?? "'");
  return {
    value: m[2].replace(/\\(.)/g, "$1"),
    contentIndex: quoteIndex + 1,
  };
}

interface ObjectField {
  valueText: string;
  /** Índice do valor dentro do texto do objeto. */
  valueIndex: number;
}

/** Campos de primeiro nível de um objeto literal `{ ... }`. */
function parseObjectFields(objectText: string): Map<string, ObjectField> {
  const fields = new Map<string, ObjectField>();
  let i = objectText.indexOf("{") + 1;
  const limit = objectText.lastIndexOf("}");
  if (i <= 0 || limit < i) return fields;
  while (i < limit) {
    const ch = objectText[i] ?? "";
    if (ch === "'" || ch === '"' || ch === "`") {
      const end = findMatchingQuote(objectText, i);
      i = end < 0 ? limit : end + 1;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const ident = /^[A-Za-z_$][\w$]*/.exec(objectText.slice(i, limit))?.[0] ?? "";
      let j = i + ident.length;
      while (j < limit && /\s/.test(objectText[j] ?? "")) j += 1;
      if (ident && objectText[j] === ":") {
        const valueStart = j + 1;
        let k = valueStart;
        let depth = 0;
        while (k < limit) {
          const c = objectText[k] ?? "";
          if (c === "'" || c === '"' || c === "`") {
            const end = findMatchingQuote(objectText, k);
            k = end < 0 ? limit : end + 1;
            continue;
          }
          if (c === "{" || c === "[" || c === "(") depth += 1;
          else if (c === "}" || c === "]" || c === ")") depth -= 1;
          else if (c === "," && depth === 0) break;
          k += 1;
        }
        if (!fields.has(ident)) {
          fields.set(ident, { valueText: objectText.slice(valueStart, k), valueIndex: valueStart });
        }
        i = k + 1;
        continue;
      }
      i += Math.max(1, ident.length);
      continue;
    }
    // Valor aninhado sem campo (não deveria ocorrer no 1º nível): pula bloco.
    if (ch === "{" || ch === "[" || ch === "(") {
      const close = ch === "{" ? "}" : ch === "[" ? "]" : ")";
      const end = findMatching(objectText, i, ch, close);
      i = end < 0 ? limit : end + 1;
      continue;
    }
    i += 1;
  }
  return fields;
}

function findMatchingQuote(content: string, quoteIndex: number): number {
  const quote = content[quoteIndex];
  let i = quoteIndex + 1;
  while (i < content.length) {
    if (content[i] === "\\") i += 2;
    else if (content[i] === quote) return i;
    else i += 1;
  }
  return -1;
}

// ---------------------------------------------------------------------------
// Componentes @Component
// ---------------------------------------------------------------------------

interface AngularComponent {
  className: string;
  selectors: string[];
  file: string;
  /** Índice do decorator no arquivo .ts. */
  index: number;
  tsContent: string;
  templateHtml: string;
  templateFile: string;
  /** Índice do início do template dentro de templateSourceContent. */
  templateBaseIndex: number;
  templateSourceContent: string;
  templateMissing: boolean;
}

interface ImportRef {
  importedName: string;
  spec: string;
  resolvedFile?: string;
}

function candidateTsFiles(base: string): string[] {
  return [base, `${base}.ts`, `${base}/index.ts`];
}

function importsOf(file: ScannedFile, byPath: Map<string, ScannedFile>): Map<string, ImportRef> {
  const imports = new Map<string, ImportRef>();
  const pattern = /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"]([^'"]+)['"]/g;
  for (const m of file.content.matchAll(pattern)) {
    const spec = m[2] ?? "";
    const base = resolveRelative(file.path, spec);
    const resolvedFile = candidateTsFiles(base).find((candidate) => byPath.has(candidate));
    for (const part of (m[1] ?? "").split(",")) {
      const piece = part.trim().replace(/^type\s+/, "");
      if (!piece) continue;
      const [imported, local] = piece.split(/\s+as\s+/).map((s) => s.trim());
      if (!imported) continue;
      const ref: ImportRef = { importedName: imported, spec };
      if (resolvedFile) ref.resolvedFile = resolvedFile;
      imports.set(local ?? imported, ref);
    }
  }
  return imports;
}

function parseComponents(
  files: ScannedFile[],
  byPath: Map<string, ScannedFile>,
): AngularComponent[] {
  const components: AngularComponent[] = [];
  for (const file of files) {
    if (!file.path.endsWith(".ts") || file.path.endsWith(".d.ts")) continue;
    if (/\.(spec|test)\.ts$/.test(file.path)) continue;
    for (const m of file.content.matchAll(/@Component\s*\(/g)) {
      const decoratorIndex = m.index ?? 0;
      const openParen = file.content.indexOf("(", decoratorIndex);
      const closeParen = findMatching(file.content, openParen, "(", ")");
      if (closeParen < 0) continue;
      const argsText = file.content.slice(openParen + 1, closeParen);
      const objectStart = argsText.indexOf("{");
      if (objectStart < 0) continue;
      const objectEnd = findMatching(argsText, objectStart, "{", "}");
      if (objectEnd < 0) continue;
      const objectText = argsText.slice(objectStart, objectEnd + 1);
      const fields = parseObjectFields(objectText);
      const fieldOffset = openParen + 1 + objectStart;

      const selectorText = fields.get("selector")
        ? stringLiteral(fields.get("selector")?.valueText ?? "")?.value
        : undefined;
      const selectors = (selectorText ?? "")
        .split(",")
        .map((s) => s.trim())
        .map((s) => /^([a-z][a-z0-9-]*)/.exec(s)?.[1])
        .filter((s): s is string => Boolean(s));

      // Nome da classe logo depois do decorator = identidade do componente.
      const after = file.content.slice(closeParen + 1, closeParen + 1200);
      const className =
        /(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(after)?.[1] ??
        `${pascalCase((file.path.split("/").pop() ?? "componente").replace(/\.component\.ts$|\.ts$/, ""))}Component`;

      let templateHtml = "";
      let templateFile = file.path;
      let templateBaseIndex = decoratorIndex;
      let templateSourceContent = file.content;
      let templateMissing = false;

      const templateUrlField = fields.get("templateUrl");
      const templateField = fields.get("template");
      const templateUrl = templateUrlField ? stringLiteral(templateUrlField.valueText)?.value : undefined;
      if (templateUrl) {
        const resolved = resolveRelative(file.path, templateUrl);
        const template = byPath.get(resolved) ?? byPath.get(normalizePath(templateUrl));
        if (template) {
          templateHtml = template.content;
          templateFile = template.path;
          templateBaseIndex = 0;
          templateSourceContent = template.content;
        } else {
          templateMissing = true;
        }
      } else if (templateField) {
        const literal = stringLiteral(templateField.valueText);
        if (literal) {
          templateHtml = literal.value;
          templateFile = file.path;
          templateBaseIndex =
            fieldOffset + templateField.valueIndex + literal.contentIndex;
          templateSourceContent = file.content;
        } else {
          templateMissing = true;
        }
      }

      components.push({
        className,
        selectors,
        file: file.path,
        index: decoratorIndex,
        tsContent: file.content,
        templateHtml,
        templateFile,
        templateBaseIndex,
        templateSourceContent,
        templateMissing,
      });
    }
  }
  return components;
}

// ---------------------------------------------------------------------------
// Rotas
// ---------------------------------------------------------------------------

interface RouteEntry {
  file: string;
  index: number;
  path?: string;
  componentName?: string;
  redirectTo?: string;
  title?: string;
  children: RouteEntry[];
  loadChildrenSpec?: string;
  loadChildrenMember?: string;
  loadComponentSpec?: string;
  loadComponentMember?: string;
}

interface RouteArrayDef {
  file: ScannedFile;
  startIndex: number;
  text: string;
  name?: string;
  root: boolean;
  childOnly: boolean;
}

interface ReaderState {
  files: ScannedFile[];
  byPath: Map<string, ScannedFile>;
  components: AngularComponent[];
  byClass: Map<string, AngularComponent[]>;
  bySelector: Map<string, AngularComponent>;
  importsByFile: Map<string, Map<string, ImportRef>>;
  routeArrays: Map<string, RouteArrayDef>;
  questions: HumanQuestion[];
  questionIds: Set<string>;
}

function addQuestion(state: ReaderState, question: HumanQuestion): void {
  if (state.questionIds.has(question.id)) return;
  state.questionIds.add(question.id);
  state.questions.push(question);
}

/** Objetos de primeiro nível de um array literal, com índice no arquivo. */
function topLevelObjects(
  arrayText: string,
  arrayIndex: number,
): Array<{ text: string; index: number }> {
  const objects: Array<{ text: string; index: number }> = [];
  let i = arrayText.indexOf("[") + 1;
  const limit = arrayText.lastIndexOf("]");
  while (i >= 0 && i < limit) {
    const ch = arrayText[i] ?? "";
    if (ch === "'" || ch === '"' || ch === "`") {
      const end = findMatchingQuote(arrayText, i);
      i = end < 0 ? limit : end + 1;
      continue;
    }
    if (ch === "{") {
      const end = findMatching(arrayText, i, "{", "}");
      if (end < 0) break;
      objects.push({ text: arrayText.slice(i, end + 1), index: arrayIndex + i });
      i = end + 1;
      continue;
    }
    if (ch === "[" || ch === "(") {
      const end = findMatching(arrayText, i, ch, ch === "[" ? "]" : ")");
      i = end < 0 ? limit : end + 1;
      continue;
    }
    i += 1;
  }
  return objects;
}

function lazyImportOf(valueText: string): { spec?: string; member?: string } {
  const spec = /import\(\s*['"]([^'"]+)['"]\s*\)/.exec(valueText)?.[1];
  const member =
    /\.then\(\s*\(?\s*[A-Za-z_$][\w$]*\s*\)?\s*=>\s*[A-Za-z_$][\w$]*\.([A-Za-z_$][\w$]*)/.exec(
      valueText,
    )?.[1] ??
    /\.then\(\s*\(?\s*[A-Za-z_$][\w$]*\s*\)?\s*=>\s*[A-Za-z_$][\w$]*\[['"]([^'"]+)['"]\]/.exec(
      valueText,
    )?.[1];
  const legacy = stringLiteral(valueText)?.value;
  const out: { spec?: string; member?: string } = {};
  if (spec) out.spec = spec;
  else if (legacy) {
    const [legacySpec, legacyMember] = legacy.split("#");
    if (legacySpec) out.spec = legacySpec;
    if (legacyMember) out.member = legacyMember;
  }
  if (member) out.member = member;
  return out;
}

function parseRouteArray(
  state: ReaderState,
  file: ScannedFile,
  arrayText: string,
  arrayIndex: number,
  guard: Set<string>,
): RouteEntry[] {
  const entries: RouteEntry[] = [];
  for (const object of topLevelObjects(arrayText, arrayIndex)) {
    const fields = parseObjectFields(object.text);
    const entry: RouteEntry = { file: file.path, index: object.index, children: [] };
    const pathField = fields.get("path");
    if (pathField) {
      const literal = stringLiteral(pathField.valueText);
      if (literal) entry.path = literal.value;
    }
    const componentField = fields.get("component");
    if (componentField) {
      const name = /^\s*([A-Za-z_$][\w$]*)/.exec(componentField.valueText)?.[1];
      if (name) entry.componentName = name;
    }
    const redirectField = fields.get("redirectTo");
    if (redirectField) {
      const literal = stringLiteral(redirectField.valueText);
      if (literal) entry.redirectTo = literal.value;
    }
    const titleField = fields.get("title");
    if (titleField) {
      const literal = stringLiteral(titleField.valueText);
      if (literal) entry.title = literal.value;
    }
    const dataField = fields.get("data");
    if (!entry.title && dataField) {
      const dataTitle = /\btitle\s*:\s*(['"`])((?:\\.|(?!\1).)*)\1/.exec(dataField.valueText);
      if (dataTitle?.[2]) entry.title = dataTitle[2];
    }
    const childrenField = fields.get("children");
    if (childrenField) {
      const childArrayStart = childrenField.valueText.indexOf("[");
      if (childArrayStart >= 0) {
        const childArrayEnd = findMatching(childrenField.valueText, childArrayStart, "[", "]");
        if (childArrayEnd >= 0) {
          entry.children = parseRouteArray(
            state,
            file,
            childrenField.valueText.slice(childArrayStart, childArrayEnd + 1),
            object.index + childrenField.valueIndex + childArrayStart,
            guard,
          );
        }
      }
    }
    const loadChildrenField = fields.get("loadChildren");
    if (loadChildrenField) {
      const lazy = lazyImportOf(loadChildrenField.valueText);
      if (lazy.spec) entry.loadChildrenSpec = lazy.spec;
      if (lazy.member) entry.loadChildrenMember = lazy.member;
    }
    const loadComponentField = fields.get("loadComponent");
    if (loadComponentField) {
      const lazy = lazyImportOf(loadComponentField.valueText);
      if (lazy.spec) entry.loadComponentSpec = lazy.spec;
      if (lazy.member) entry.loadComponentMember = lazy.member;
    }
    entries.push(entry);
  }

  // Spread de outro array de rotas: { ... } não, `...outrasRotas` no array.
  const inner = arrayText.slice(arrayText.indexOf("[") + 1, arrayText.lastIndexOf("]"));
  for (const m of inner.matchAll(/\.\.\.\s*([A-Za-z_$][\w$]*)/g)) {
    const name = m[1];
    if (!name) continue;
    const def = findRouteArrayByName(state, file, name);
    if (!def) continue;
    const key = `${def.file.path}:${def.startIndex}`;
    if (guard.has(key)) continue;
    const spread = parseRouteArray(state, def.file, def.text, def.startIndex, new Set([...guard, key]));
    entries.push(...spread);
  }
  return entries.sort((a, b) => a.index - b.index);
}

function registerRouteArray(
  state: ReaderState,
  file: ScannedFile,
  startIndex: number,
  name: string | undefined,
  root: boolean,
  childOnly: boolean,
): RouteArrayDef | undefined {
  const end = findMatching(file.content, startIndex, "[", "]");
  if (end < 0) return undefined;
  const text = file.content.slice(startIndex, end + 1);
  if (!/\bpath\s*:/.test(text) && !/\.\.\./.test(text)) return undefined;
  const key = `${file.path}:${startIndex}`;
  const existing = state.routeArrays.get(key);
  if (existing) {
    existing.root = existing.root || root;
    existing.childOnly = existing.childOnly && childOnly;
    if (name && !existing.name) existing.name = name;
    return existing;
  }
  const def: RouteArrayDef = { file, startIndex, text, root, childOnly };
  if (name) def.name = name;
  state.routeArrays.set(key, def);
  return def;
}

/** `const nome (: Routes)? = [ ... ]` num arquivo. */
function constArrayIn(
  state: ReaderState,
  file: ScannedFile,
  name: string,
): RouteArrayDef | undefined {
  const pattern = new RegExp(
    `(?:export\\s+)?const\\s+${name.replace(/\$/g, "\\$")}\\b[^=;]*=\\s*\\[`,
  );
  const m = pattern.exec(file.content);
  if (!m) return undefined;
  const startIndex = file.content.indexOf("[", m.index);
  return registerRouteArray(state, file, startIndex, name, false, false);
}

function findRouteArrayByName(
  state: ReaderState,
  fromFile: ScannedFile,
  name: string,
): RouteArrayDef | undefined {
  const local = constArrayIn(state, fromFile, name);
  if (local) return local;
  const imported = state.importsByFile.get(fromFile.path)?.get(name);
  if (imported?.resolvedFile) {
    const target = state.byPath.get(imported.resolvedFile);
    if (target) return constArrayIn(state, target, imported.importedName);
  }
  // Exportado de outro arquivo (ex.: ADMIN_ROUTES) sem import no arquivo atual.
  for (const file of state.files) {
    if (!file.path.endsWith(".ts")) continue;
    const def = constArrayIn(state, file, name);
    if (def) return def;
  }
  return undefined;
}

function isAppRouteFile(path: string): boolean {
  return /(^|\/)(app\.routes|app-routing\.module|app\.routing|main|app\.config)\.ts$/.test(path);
}

function discoverRouteArrays(state: ReaderState): void {
  for (const file of state.files) {
    if (!file.path.endsWith(".ts") || /\.(spec|test|d)\.ts$/.test(file.path)) continue;

    // RouterModule.forRoot/forChild(...) e provideRouter(...)
    for (const m of file.content.matchAll(
      /(RouterModule\s*\.\s*(forRoot|forChild)|provideRouter)\s*\(/g,
    )) {
      const isRoot = !m[2] || m[2] === "forRoot";
      const openParen = file.content.indexOf("(", m.index ?? 0);
      let i = openParen + 1;
      while (i < file.content.length && /\s/.test(file.content[i] ?? "")) i += 1;
      if (file.content[i] === "[") {
        registerRouteArray(state, file, i, undefined, isRoot, !isRoot);
      } else {
        const name = /^[A-Za-z_$][\w$]*/.exec(file.content.slice(i))?.[0];
        if (name) {
          const def = findRouteArrayByName(state, file, name);
          if (def) {
            def.root = def.root || isRoot;
            def.childOnly = def.childOnly && !isRoot;
          }
        }
      }
    }

    // const rotas: Routes = [...] (app.* = raiz; feature = só via loadChildren)
    for (const m of file.content.matchAll(
      /(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*:\s*(?:Routes|Route\[\])\s*=\s*\[/g,
    )) {
      const startIndex = file.content.indexOf("[", m.index ?? 0);
      registerRouteArray(state, file, startIndex, m[1], isAppRouteFile(file.path), false);
    }

    // Arquivo de rotas exportando array sem tipo explícito.
    if (/\.(routes|routing)\.ts$|-routing\.module\.ts$/.test(file.path)) {
      for (const m of file.content.matchAll(
        /export\s+(?:default\s+)?(?:const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*)?\[/g,
      )) {
        const startIndex = file.content.indexOf("[", m.index ?? 0);
        registerRouteArray(state, file, startIndex, m[1], isAppRouteFile(file.path), false);
      }
    }
  }
}

/** Arquivo alvo de um import preguiçoso (loadChildren/loadComponent). */
function resolveLazyFile(
  state: ReaderState,
  fromFile: string,
  spec: string,
): ScannedFile | undefined {
  const base = resolveRelative(fromFile, spec);
  const candidates = [
    ...candidateTsFiles(base),
    `${base.replace(/\.module$/, "-routing.module")}.ts`,
    `${base.replace(/\.module$/, ".routes")}.ts`,
    `${base}.routes.ts`,
    `${base}-routing.module.ts`,
  ];
  for (const candidate of candidates) {
    const found = state.byPath.get(candidate);
    if (found) return found;
  }
  // Import de pasta/módulo: procura o arquivo de rotas dentro dela.
  const dirPrefix = `${dirname(base)}/`;
  const inDir = state.files.filter(
    (f) =>
      f.path.startsWith(dirPrefix) &&
      /(\.routes|-routing\.module|\.routing)\.ts$/.test(f.path),
  );
  return inDir[0];
}

function routeArraysInFile(state: ReaderState, file: ScannedFile): RouteArrayDef[] {
  // Garante descoberta mesmo se o arquivo só foi alcançado via loadChildren.
  for (const m of file.content.matchAll(
    /(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::\s*(?:Routes|Route\[\]))?\s*=\s*\[/g,
  )) {
    const startIndex = file.content.indexOf("[", m.index ?? 0);
    registerRouteArray(state, file, startIndex, m[1], false, false);
  }
  return [...state.routeArrays.values()].filter((def) => def.file.path === file.path);
}

interface PageRoute {
  url: string;
  entry: RouteEntry;
  componentName?: string;
  component?: AngularComponent;
  /** loadChildren/loadComponent/componente não resolvido. */
  unresolved?: string;
  confidence: number;
}

function joinUrl(prefix: string, path: string): string {
  const clean = path.replace(/^\/+|\/+$/g, "");
  if (!clean) return prefix || "/";
  if (!prefix || prefix === "/") return `/${clean}`;
  return `${prefix.replace(/\/$/, "")}/${clean}`;
}

function resolveComponent(
  state: ReaderState,
  entry: RouteEntry,
  name: string,
): AngularComponent | undefined {
  const imported = state.importsByFile.get(entry.file)?.get(name);
  if (imported?.resolvedFile) {
    const inFile = state.components.filter((c) => c.file === imported.resolvedFile);
    const exact = inFile.find((c) => c.className === imported.importedName);
    if (exact) return exact;
    if (inFile.length === 1) return inFile[0];
  }
  const candidates = state.byClass.get(name) ?? [];
  if (candidates.length > 1) {
    addQuestion(state, {
      id: `q:angular-componente-duplicado:${slugify(name)}`,
      topic: `componente:${name}`,
      question: `Existem ${candidates.length} componentes Angular chamados ${name} (${candidates
        .map((c) => c.file)
        .join(", ")}). Qual deles é a página da rota?`,
      reason: "Nome de classe duplicado sem import que desambigue na rota.",
      confidence: 0.5,
      evidence: candidates.map((c) => ({
        file: c.file,
        line: lineAt(c.tsContent, c.index),
        detail: `Componente ${name} declarado aqui`,
      })),
    });
  }
  return candidates[0];
}

function expandRoutes(
  state: ReaderState,
  entries: RouteEntry[],
  prefix: string,
  visitedLazy: Set<string>,
  out: PageRoute[],
): void {
  for (const entry of entries) {
    const path = entry.path ?? "";
    if (path === "**" || path.endsWith("/**")) {
      const file = state.byPath.get(entry.file);
      addQuestion(state, {
        id: `q:angular-rota-catch-all:${slugify(entry.file)}`,
        topic: "rota:**",
        question:
          "A rota curinga (**) do Angular é a página 404 da loja? Ela deve virar página de erro no FastStore ou só redirect para a home?",
        reason: "Rota catch-all não é página de vitrine; destino precisa de decisão humana.",
        confidence: 0.5,
        evidence: [
          {
            file: entry.file,
            line: file ? lineAt(file.content, entry.index) : 1,
            detail: `Rota curinga "**"${entry.redirectTo ? ` com redirect para ${entry.redirectTo}` : ""}`,
          },
        ],
      });
      continue;
    }
    const url = joinUrl(prefix, path);
    const hasChildren = entry.children.length > 0;
    const hasEmptyChild = entry.children.some((child) => (child.path ?? "") === "");

    if (entry.loadChildrenSpec) {
      const target = resolveLazyFile(state, entry.file, entry.loadChildrenSpec);
      const defs = target ? routeArraysInFile(state, target) : [];
      const def =
        defs.find((d) => entry.loadChildrenMember && d.name === entry.loadChildrenMember) ??
        defs.find((d) => d.childOnly) ??
        defs[0];
      const visitKey = def ? `${def.file.path}:${def.startIndex}@${url}` : "";
      if (target && def && !visitedLazy.has(visitKey)) {
        const childEntries = parseRouteArray(
          state,
          def.file,
          def.text,
          def.startIndex,
          new Set([`${def.file.path}:${def.startIndex}`]),
        );
        expandRoutes(state, childEntries, url, new Set([...visitedLazy, visitKey]), out);
      } else if (target && def && visitedLazy.has(visitKey)) {
        const file = state.byPath.get(entry.file);
        addQuestion(state, {
          id: `q:angular-load-children-ciclo:${slugify(url)}`,
          topic: `rota:${url}`,
          question: `O loadChildren da rota ${url} aponta para um módulo já expandido nesse caminho (possível ciclo). Como essa área deve ser migrada?`,
          reason: "Ciclo ou repetição de módulo preguiçoso detectado na expansão das rotas.",
          confidence: 0.45,
          evidence: [
            {
              file: entry.file,
              line: file ? lineAt(file.content, entry.index) : 1,
              detail: `loadChildren "${entry.loadChildrenSpec}" na rota ${url}`,
            },
          ],
        });
      } else {
        const file = state.byPath.get(entry.file);
        const view = entry.loadChildrenMember
          ? entry.loadChildrenMember.replace(/_ROUTES?$/i, "")
          : `${pascalCase(path.split("/").pop() ?? "modulo")}Component`;
        addQuestion(state, {
          id: `q:angular-load-children:${slugify(url)}`,
          topic: `rota:${url}`,
          question: `Não consegui resolver o módulo preguiçoso (loadChildren) da rota ${url} ("${entry.loadChildrenSpec}"). Quais páginas existem dentro dele?`,
          reason: "Arquivo de rotas do módulo não encontrado nos arquivos escaneados.",
          confidence: 0.45,
          evidence: [
            {
              file: entry.file,
              line: file ? lineAt(file.content, entry.index) : 1,
              detail: `loadChildren "${entry.loadChildrenSpec}" sem arquivo de rotas resolvido`,
            },
          ],
        });
        out.push({
          url,
          entry,
          componentName: view,
          unresolved: `loadChildren "${entry.loadChildrenSpec}" não resolvido`,
          confidence: 0.45,
        });
      }
      if (!hasChildren) continue;
    }

    if (hasChildren) {
      expandRoutes(state, entry.children, url, visitedLazy, out);
      // Componente pai com filho de path "" é só casca (router-outlet):
      // a página é o filho. Sem filho vazio, o pai também é página.
      if (!entry.componentName && !entry.loadComponentSpec) continue;
      if (hasEmptyChild) continue;
    }

    if (entry.redirectTo && !entry.componentName && !entry.loadComponentSpec) continue;

    if (entry.loadComponentSpec || entry.loadComponentMember) {
      const member = entry.loadComponentMember;
      let component = member ? resolveComponent(state, entry, member) : undefined;
      if (!component && entry.loadComponentSpec) {
        const target = resolveLazyFile(state, entry.file, entry.loadComponentSpec);
        if (target) {
          const inFile = state.components.filter((c) => c.file === target.path);
          component = member
            ? inFile.find((c) => c.className === member) ?? inFile[0]
            : inFile[0];
        }
      }
      if (component) {
        out.push({ url, entry, componentName: component.className, component, confidence: 0.9 });
      } else {
        const file = state.byPath.get(entry.file);
        const view =
          member ?? `${pascalCase(path.split("/").pop() ?? "pagina")}Component`;
        addQuestion(state, {
          id: `q:angular-load-component:${slugify(url)}`,
          topic: `rota:${url}`,
          question: `Não consegui resolver o componente preguiçoso (loadComponent) da rota ${url}. Qual componente renderiza essa página?`,
          reason: "Componente do loadComponent não encontrado nos arquivos escaneados.",
          confidence: 0.45,
          evidence: [
            {
              file: entry.file,
              line: file ? lineAt(file.content, entry.index) : 1,
              detail: `loadComponent "${entry.loadComponentSpec ?? ""}" sem componente resolvido`,
            },
          ],
        });
        out.push({
          url,
          entry,
          componentName: view,
          unresolved: "loadComponent não resolvido",
          confidence: 0.45,
        });
      }
      continue;
    }

    if (entry.componentName) {
      const component = resolveComponent(state, entry, entry.componentName);
      if (component) {
        out.push({
          url,
          entry,
          componentName: entry.componentName,
          component,
          confidence: component.templateMissing ? 0.75 : 0.9,
        });
      } else {
        const file = state.byPath.get(entry.file);
        addQuestion(state, {
          id: `q:angular-componente-nao-encontrado:${slugify(entry.componentName)}`,
          topic: `componente:${entry.componentName}`,
          question: `A rota ${url} aponta para o componente ${entry.componentName}, que não foi encontrado nos arquivos escaneados. Ele existe em outro módulo/pacote?`,
          reason: "Componente referenciado pela rota sem declaração @Component localizada.",
          confidence: 0.5,
          evidence: [
            {
              file: entry.file,
              line: file ? lineAt(file.content, entry.index) : 1,
              detail: `Rota ${url} -> ${entry.componentName} (não localizado)`,
            },
          ],
        });
        out.push({
          url,
          entry,
          componentName: entry.componentName,
          unresolved: `componente ${entry.componentName} não localizado`,
          confidence: 0.5,
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Seções a partir de templates
// ---------------------------------------------------------------------------

interface ChildUsage {
  component: AngularComponent;
  index: number;
}

/** Seletores de componentes conhecidos usados num template, na ordem. */
function childUsages(state: ReaderState, templateHtml: string): ChildUsage[] {
  const usages: ChildUsage[] = [];
  const seen = new Set<string>();
  for (const m of templateHtml.matchAll(/<([a-z][a-z0-9-]*)\b/g)) {
    const tag = m[1] ?? "";
    if (tag === "router-outlet" || tag.startsWith("ng-")) continue;
    const component = state.bySelector.get(tag);
    if (!component || seen.has(component.className)) continue;
    seen.add(component.className);
    usages.push({ component, index: m.index ?? 0 });
  }
  return usages;
}

function componentSection(component: AngularComponent): FrontendSectionDraft {
  return {
    name: componentSectionName(component.className.replace(/Component$/, "")),
    kind: "component",
    file: component.templateFile,
    index: component.templateBaseIndex,
    html: component.templateHtml,
    includes: [component.className],
    sourceContent: component.templateSourceContent,
  };
}

/** Seção do componente + seções dos componentes aninhados no template dele. */
function componentSectionsDeep(
  state: ReaderState,
  component: AngularComponent,
  visited: Set<string>,
): FrontendSectionDraft[] {
  if (visited.has(component.className)) return [];
  visited.add(component.className);
  const drafts = [componentSection(component)];
  for (const usage of childUsages(state, component.templateHtml)) {
    drafts.push(...componentSectionsDeep(state, usage.component, visited));
  }
  return drafts;
}

function isLayoutComponent(component: AngularComponent): "header" | "footer" | undefined {
  const hay = `${component.className} ${component.selectors.join(" ")}`.toLowerCase();
  if (/header|topo|cabecalho|navbar|menu/.test(hay)) return "header";
  if (/footer|rodape/.test(hay)) return "footer";
  return undefined;
}

function uncoveredFormDrafts(
  component: AngularComponent,
  semantic: FrontendSectionDraft[],
): Array<{ pos: number; draft: FrontendSectionDraft }> {
  const out: Array<{ pos: number; draft: FrontendSectionDraft }> = [];
  const ranges = semantic.map((d) => ({
    start: d.index - component.templateBaseIndex,
    end: d.index - component.templateBaseIndex + d.html.length,
  }));
  for (const m of component.templateHtml.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const pos = m.index ?? 0;
    if (ranges.some((r) => pos >= r.start && pos < r.end)) continue;
    const hay = `${m[1] ?? ""} ${stripMarkup(m[2] ?? "")}`.toLowerCase();
    const name = /newsletter|assinar/.test(hay)
      ? "newsletter"
      : /cep|frete/.test(hay)
        ? "frete"
        : /busca|search|pesquisar/.test(hay)
          ? "busca"
          : /checkout|pagamento|finalizar/.test(hay)
            ? "checkout-form"
            : /contato/.test(hay)
              ? "contato"
              : "formulario";
    out.push({
      pos,
      draft: {
        name,
        kind: "form",
        file: component.templateFile,
        index: component.templateBaseIndex + pos,
        html: m[0],
        includes: [],
        sourceContent: component.templateSourceContent,
      },
    });
  }
  return out;
}

function seoOf(component: AngularComponent, routeTitle?: string): {
  title?: string;
  metaDescription?: string;
} {
  const ts = component.tsContent;
  let title = routeTitle;
  if (!title) {
    const m = /\.setTitle\(\s*(['"`])((?:\\.|(?!\1).)*)\1/.exec(ts);
    if (m?.[2] && !m[2].includes("${")) title = m[2];
  }
  let metaDescription: string | undefined;
  let ogDescription: string | undefined;
  for (const m of ts.matchAll(/\.(?:updateTag|addTag|addTags)\(\s*\[?\s*\{([^}]*)\}/g)) {
    const body = m[1] ?? "";
    const name = /\bname\s*:\s*(['"`])((?:\\.|(?!\1).)*)\1/.exec(body)?.[2];
    const property = /\bproperty\s*:\s*(['"`])((?:\\.|(?!\1).)*)\1/.exec(body)?.[2];
    const content = /\bcontent\s*:\s*(['"`])((?:\\.|(?!\1).)*)\1/.exec(body)?.[2];
    if (!content || content.includes("${")) continue;
    if (name === "description" && !metaDescription) metaDescription = content;
    if (property === "og:description" && !ogDescription) ogDescription = content;
  }
  const seo: { title?: string; metaDescription?: string } = {};
  if (title) seo.title = title;
  const meta = metaDescription ?? ogDescription;
  if (meta) seo.metaDescription = meta;
  return seo;
}

function pageDraftOf(
  state: ReaderState,
  pageRoute: PageRoute,
  layoutHeaders: AngularComponent[],
  layoutFooters: AngularComponent[],
  appComponent?: AngularComponent,
): FrontendPageDraft {
  const { entry, url, component } = pageRoute;
  const routeFile = state.byPath.get(entry.file);
  const routeLine = routeFile ? lineAt(routeFile.content, entry.index) : 1;
  const view = pageRoute.componentName ?? pascalCase(url) ?? "PaginaComponent";
  let type: PageType = pageTypeFromUrlOrName(url);
  if (type === "other") {
    const byName = pageTypeFromUrlOrName(view.replace(/Component$/, ""));
    if (byName !== "other") type = byName;
  }

  if (!component) {
    return {
      view,
      url,
      type,
      file: entry.file,
      content: "",
      confidence: Math.min(pageRoute.confidence, 0.55),
      evidenceDetail: `Rota Angular ${url} (${entry.file}:${routeLine}) — ${pageRoute.unresolved ?? "componente não resolvido"}`,
      sections: [],
    };
  }

  const visited = new Set<string>([component.className]);
  const semantic = semanticSectionDrafts(component.templateHtml, component.templateFile).map(
    (draft) => ({
      ...draft,
      index: component.templateBaseIndex + draft.index,
      sourceContent: component.templateSourceContent,
    }),
  );
  const bodyItems: Array<{ pos: number; drafts: FrontendSectionDraft[] }> = semantic.map(
    (draft) => ({ pos: draft.index - component.templateBaseIndex, drafts: [draft] }),
  );
  for (const usage of childUsages(state, component.templateHtml)) {
    const drafts = componentSectionsDeep(state, usage.component, visited);
    if (drafts.length > 0) bodyItems.push({ pos: usage.index, drafts });
  }
  for (const form of uncoveredFormDrafts(component, semantic)) {
    bodyItems.push({ pos: form.pos, drafts: [form.draft] });
  }
  bodyItems.sort((a, b) => a.pos - b.pos);
  const bodySections = bodyItems.flatMap((item) => item.drafts);

  // Header/footer do AppComponent herdados nas páginas de vitrine,
  // sem duplicar o que a própria página já inclui (componente ou bloco).
  const inherited = (layout: AngularComponent[], kind: "header" | "footer") => {
    if (type === "checkout" || type === "admin") return [];
    // Só bloco <header>/<footer> de verdade (ou nome exato de topo/rodapé)
    // dispensa o herdado — "cabecalho-catalogo" é título da página, não topo.
    const alreadyInline = semantic.some((draft) => {
      const name = draft.name.toLowerCase();
      return kind === "header"
        ? draft.kind === "header" || /^(topo|cabecalho|navbar|menu-principal)$/.test(name)
        : draft.kind === "footer" || /^(rodape|footer)$/.test(name);
    });
    if (alreadyInline) return [];
    return layout.flatMap((layoutComponent) =>
      componentSectionsDeep(state, layoutComponent, visited),
    );
  };
  const sections = [
    ...inherited(layoutHeaders, "header"),
    ...bodySections,
    ...inherited(layoutFooters, "footer"),
  ];

  const seo = seoOf(component, entry.title);
  const draft: FrontendPageDraft = {
    view: component.className,
    url,
    type,
    file: component.file,
    content: component.templateHtml,
    // Tipo não reconhecido baixa a confiança: vira pergunta no finalize.
    confidence: type === "other" ? Math.min(pageRoute.confidence, 0.55) : pageRoute.confidence,
    evidenceDetail: `Rota Angular ${url} -> ${component.className} (${entry.file}:${routeLine}); componente em ${component.file}:${lineAt(component.tsContent, component.index)}`,
    sections,
    analyticsEvents: [
      ...analyticsEventsOf(component.tsContent),
      ...analyticsEventsOf(component.templateHtml),
    ],
  };
  if (appComponent && type !== "checkout" && type !== "admin") {
    draft.layout = appComponent.className;
  }
  if (seo.title) draft.title = seo.title;
  if (seo.metaDescription) draft.metaDescription = seo.metaDescription;
  const h1 = headingsOf(component.templateHtml, "h1")[0];
  if (h1) draft.h1 = h1;
  return draft;
}

// ---------------------------------------------------------------------------
// Integrações por serviço injetado/declarado
// ---------------------------------------------------------------------------

const KNOWN_SERVICE_INTEGRATIONS: Array<{
  pattern: RegExp;
  name: string;
  category: IrIntegration["category"];
}> = [
  { pattern: /mercado.?pago/i, name: "Mercado Pago", category: "payment" },
  { pattern: /stripe/i, name: "Stripe", category: "payment" },
  { pattern: /pagar\.?me/i, name: "Pagar.me", category: "payment" },
  { pattern: /pagseguro|pagbank/i, name: "PagSeguro", category: "payment" },
  { pattern: /correios/i, name: "Correios", category: "shipping" },
  { pattern: /melhor.?envio/i, name: "Melhor Envio", category: "shipping" },
  { pattern: /viacep/i, name: "ViaCEP", category: "shipping" },
  { pattern: /\bbling/i, name: "Bling", category: "erp" },
  { pattern: /tiny/i, name: "Tiny ERP", category: "erp" },
  { pattern: /sendgrid/i, name: "SendGrid", category: "email" },
  { pattern: /mailchimp/i, name: "Mailchimp", category: "email" },
  { pattern: /algolia/i, name: "Algolia", category: "search" },
  { pattern: /whatsapp/i, name: "WhatsApp", category: "messaging" },
  { pattern: /sentry/i, name: "Sentry", category: "other" },
  { pattern: /hotjar/i, name: "Hotjar", category: "analytics" },
  { pattern: /google.?analytics|gtag/i, name: "Google Analytics", category: "analytics" },
];

/** Serviços genéricos só entram se a categoria ainda não tem integração. */
const GENERIC_SERVICE_INTEGRATIONS: Array<{
  pattern: RegExp;
  name: string;
  category: IrIntegration["category"];
}> = [
  { pattern: /pagamento|payment/i, name: "Pagamento (serviço da loja)", category: "payment" },
  { pattern: /frete|shipping/i, name: "Frete (serviço da loja)", category: "shipping" },
  { pattern: /analytics/i, name: "Analytics (serviço da loja)", category: "analytics" },
];

function serviceIntegrations(files: ScannedFile[], base: IrIntegration[]): IrIntegration[] {
  const byId = new Map(base.map((integration) => [integration.id, integration]));
  const occurrences: Array<{ service: string; file: ScannedFile; index: number }> = [];
  for (const file of files) {
    if (!file.path.endsWith(".ts") || /\.(spec|test|d)\.ts$/.test(file.path)) continue;
    // constructor(private produtos: ProdutosService, ...)
    for (const ctor of file.content.matchAll(/constructor\s*\(/g)) {
      const openParen = file.content.indexOf("(", ctor.index ?? 0);
      const closeParen = findMatching(file.content, openParen, "(", ")");
      if (closeParen < 0) continue;
      const params = file.content.slice(openParen + 1, closeParen);
      for (const m of params.matchAll(/:\s*([A-Z][A-Za-z0-9]*Service)\b/g)) {
        if (m[1]) {
          occurrences.push({
            service: m[1],
            file,
            index: openParen + 1 + (m.index ?? 0),
          });
        }
      }
    }
    // inject(ProdutosService)
    for (const m of file.content.matchAll(/\binject\(\s*([A-Z][A-Za-z0-9]*Service)\b/g)) {
      if (m[1]) occurrences.push({ service: m[1], file, index: m.index ?? 0 });
    }
    // Declaração do próprio serviço (mesmo sem injeção localizada).
    for (const m of file.content.matchAll(/class\s+([A-Z][A-Za-z0-9]*Service)\b/g)) {
      if (m[1]) occurrences.push({ service: m[1], file, index: m.index ?? 0 });
    }
  }

  const addIntegration = (
    name: string,
    category: IrIntegration["category"],
    confidence: number,
    occurrence: { service: string; file: ScannedFile; index: number },
  ): void => {
    const id = `integration:${slugify(name)}`;
    const evidence = {
      file: occurrence.file.path,
      line: lineAt(occurrence.file.content, occurrence.index),
      detail: `Serviço Angular ${occurrence.service} associado a ${name}`,
    };
    const existing = byId.get(id);
    if (existing) {
      if (
        existing.evidence.length < 5 &&
        !existing.evidence.some((e) => e.file === evidence.file && e.line === evidence.line)
      ) {
        existing.evidence.push(evidence);
      }
      existing.confidence = Math.max(existing.confidence, confidence);
      return;
    }
    const configKeys = [
      ...new Set(
        [...occurrence.file.content.matchAll(/environment\.([a-zA-Z][a-zA-Z0-9]*)/g)]
          .map((m) => (m[1] ? `environment.${m[1]}` : ""))
          .filter(Boolean),
      ),
    ];
    byId.set(id, { id, name, category, configKeys, confidence, evidence: [evidence] });
  };

  for (const occurrence of occurrences) {
    const known = KNOWN_SERVICE_INTEGRATIONS.find((k) => k.pattern.test(occurrence.service));
    if (known) addIntegration(known.name, known.category, 0.85, occurrence);
  }
  for (const occurrence of occurrences) {
    if (KNOWN_SERVICE_INTEGRATIONS.some((k) => k.pattern.test(occurrence.service))) continue;
    const generic = GENERIC_SERVICE_INTEGRATIONS.find((g) => g.pattern.test(occurrence.service));
    if (!generic) continue;
    const categoryCovered = [...byId.values()].some((i) => i.category === generic.category);
    if (!categoryCovered) addIntegration(generic.name, generic.category, 0.6, occurrence);
  }

  // HttpClient para API própria com URL montada (environment.apiUrl etc.),
  // quando a detecção compartilhada não pegou a chamada literal.
  if (!byId.has("integration:api-propria-da-loja")) {
    outer: for (const file of files) {
      if (!file.path.endsWith(".ts")) continue;
      for (const m of file.content.matchAll(
        /this\.http\.(?:get|post|put|patch|delete)\s*(?:<[^>]*>)?\(\s*([^,)]{0,120})/g,
      )) {
        const arg = m[1] ?? "";
        if (/environment\.|apiUrl|\/api\//.test(arg)) {
          addIntegration("API própria da loja", "other", 0.7, {
            service: "HttpClient",
            file,
            index: m.index ?? 0,
          });
          break outer;
        }
      }
    }
  }

  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

// ---------------------------------------------------------------------------
// Leitor
// ---------------------------------------------------------------------------

function hasAngularSignal(files: ScannedFile[]): boolean {
  const deps = packageDeps(files);
  const hasComponent = files.some(
    (f) => f.path.endsWith(".ts") && /@Component\s*\(/.test(f.content),
  );
  if (deps.has("@angular/core") && hasComponent) return true;
  const hasRoutingFile = files.some(
    (f) =>
      /(\.routes\.ts$|(^|\/)app-routing[^/]*\.ts$|-routing\.module\.ts$)/.test(f.path) &&
      (/RouterModule/.test(f.content) || /@angular\/router/.test(f.content)),
  );
  if (hasRoutingFile) return true;
  if (
    deps.has("@angular/core") &&
    files.some((f) => f.path.endsWith(".ts") && /RouterModule\s*\.\s*(forRoot|forChild)/.test(f.content))
  ) {
    return true;
  }
  return false;
}

export const angularReader: StoreReader = {
  id: "angular-ts",
  name: "Leitor de frontend Angular (TypeScript determinístico)",
  capabilities: [
    {
      dimension: "frontend",
      technology: "angular",
      extracts: [
        "páginas a partir das rotas (RouterModule/provideRouter/*.routes.ts)",
        "seções/componentes classificados",
        "conteúdo",
        "formulários/interações",
        "SEO (Title/Meta/h1)",
        "integrações e analytics",
      ],
      depth: "heuristica-textual",
    },
    {
      dimension: "frontend",
      technology: "scss-css",
      extracts: ["tokens de cor/fonte/raio/espaçamento", "breakpoints"],
      depth: "heuristica-textual",
    },
  ],
  supports(context: ReaderContext): boolean {
    return hasAngularSignal(context.files);
  },
  read(context: ReaderContext): ReaderFragment {
    const files = context.files;
    const byPath = new Map(files.map((f) => [f.path, f]));
    const components = parseComponents(files, byPath);
    const byClass = new Map<string, AngularComponent[]>();
    const bySelector = new Map<string, AngularComponent>();
    for (const component of components) {
      const list = byClass.get(component.className) ?? [];
      list.push(component);
      byClass.set(component.className, list);
      for (const selector of component.selectors) {
        if (!bySelector.has(selector)) bySelector.set(selector, component);
      }
    }
    const importsByFile = new Map<string, Map<string, ImportRef>>();
    for (const file of files) {
      if (file.path.endsWith(".ts")) importsByFile.set(file.path, importsOf(file, byPath));
    }

    const state: ReaderState = {
      files,
      byPath,
      components,
      byClass,
      bySelector,
      importsByFile,
      routeArrays: new Map(),
      questions: [],
      questionIds: new Set(),
    };

    discoverRouteArrays(state);
    const allDefs = [...state.routeArrays.values()];
    let rootDefs = allDefs.filter((def) => def.root);
    if (rootDefs.length === 0) {
      // Sem raiz explícita: usa os arrays conhecidos que não são forChild.
      rootDefs = allDefs.filter((def) => !def.childOnly);
    }
    rootDefs.sort(
      (a, b) => a.file.path.localeCompare(b.file.path) || a.startIndex - b.startIndex,
    );

    const pageRoutes: PageRoute[] = [];
    for (const def of rootDefs) {
      const entries = parseRouteArray(
        state,
        def.file,
        def.text,
        def.startIndex,
        new Set([`${def.file.path}:${def.startIndex}`]),
      );
      expandRoutes(state, entries, "/", new Set(), pageRoutes);
    }

    // Uma página por URL: duplicata com outro componente vira pergunta.
    const byUrl = new Map<string, PageRoute>();
    const deduped: PageRoute[] = [];
    for (const pageRoute of pageRoutes) {
      const existing = byUrl.get(pageRoute.url);
      if (!existing) {
        byUrl.set(pageRoute.url, pageRoute);
        deduped.push(pageRoute);
        continue;
      }
      if (existing.componentName === pageRoute.componentName) continue;
      const evidenceOf = (route: PageRoute) => {
        const file = byPath.get(route.entry.file);
        return {
          file: route.entry.file,
          line: file ? lineAt(file.content, route.entry.index) : 1,
          detail: `Rota ${route.url} -> ${route.componentName ?? "(sem componente)"}`,
        };
      };
      addQuestion(state, {
        id: `q:angular-rota-duplicada:${slugify(pageRoute.url) || "raiz"}`,
        topic: `rota:${pageRoute.url}`,
        question: `Duas páginas Angular reivindicam a URL ${pageRoute.url} (${existing.componentName} e ${pageRoute.componentName}). Qual delas fica na loja nova?`,
        reason: "URL duplicada nas rotas; a IR mantém uma página por URL.",
        confidence: 0.5,
        evidence: [evidenceOf(existing), evidenceOf(pageRoute)],
      });
    }

    const appComponent =
      components.find((c) => c.className === "AppComponent") ??
      components.find((c) => c.selectors.includes("app-root")) ??
      components.find((c) => /(^|\/)app\.component\.ts$/.test(c.file));
    const layoutHeaders: AngularComponent[] = [];
    const layoutFooters: AngularComponent[] = [];
    if (appComponent) {
      for (const usage of childUsages(state, appComponent.templateHtml)) {
        const kind = isLayoutComponent(usage.component);
        if (kind === "header") layoutHeaders.push(usage.component);
        else if (kind === "footer") layoutFooters.push(usage.component);
      }
    }

    const drafts = deduped.map((pageRoute) =>
      pageDraftOf(state, pageRoute, layoutHeaders, layoutFooters, appComponent),
    );
    const { pages, sections, questions } = finalizeFrontendPages(drafts, "Angular");
    // Página não resolvida já tem pergunta própria (loadChildren/componente):
    // não duplicar com a pergunta genérica de confiança baixa do finalize.
    const unresolvedViews = new Set(
      deduped.filter((route) => route.unresolved).map((route) => route.componentName),
    );
    const unresolvedPageIds = new Set(
      pages.filter((page) => unresolvedViews.has(page.view)).map((page) => page.id),
    );
    for (const question of questions) {
      if (unresolvedPageIds.has(question.topic)) continue;
      addQuestion(state, question);
    }

    return {
      pages,
      sections,
      tokens: parseDesignTokens(files),
      integrations: serviceIntegrations(files, detectFrontendIntegrations(files)),
      questions: [...state.questions].sort((a, b) => a.id.localeCompare(b.id)),
    };
  },
};

/** Alias seguindo o id do leitor, para quem integra pelo registry. */
export const angularTsReader = angularReader;
