import type { ScannedFile } from "../scanner";
import type { HumanQuestion, PageType } from "../store-ir-v1";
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
import { lineAt, slugify, type ReaderContext, type ReaderFragment, type StoreReader } from "./sdk";

/**
 * Leitor de apresentação React/Next + CSS/Tailwind (TypeScript determinístico).
 *
 * Cobre app router (app/**\/page.tsx, layouts aninhados, route groups e
 * segmentos dinâmicos), pages router (pages/**, _app) e React Router
 * (<Route> e objetos de rota) quando não há app/pages cobrindo a URL.
 * Componentes importados e usados no JSX são resolvidos para o arquivo de
 * origem (imports relativos, alias @/~/ e paths do tsconfig) e viram seções
 * candidatas a reaproveitamento no FastStore — mesma tecnologia React.
 * Heurística textual estruturada, sem executar código do cliente, com
 * evidência arquivo:linha e confiança por item.
 */

const JSX_FILE = /\.(tsx|jsx)$/;
const RESOLVE_EXTENSIONS = [".tsx", ".jsx", ".ts", ".js"];

/** Primitivos/framework: não viram seção da vitrine. */
const KNOWN_PRIMITIVES = new Set([
  "Link",
  "Image",
  "Head",
  "Script",
  "Form",
  "Fragment",
  "Suspense",
  "StrictMode",
  "Component",
  "Route",
  "Routes",
  "BrowserRouter",
  "HashRouter",
  "MemoryRouter",
  "Navigate",
  "Outlet",
  "RouterProvider",
  "StaticRouter",
]);

function isKnownPrimitive(name: string): boolean {
  if (KNOWN_PRIMITIVES.has(name) || /Provider$/.test(name) || /Context$/.test(name)) return true;
  // Folhas de UI e primitivos de biblioteca (ícone, botão, skeleton,
  // Transition/Dialog do Headless UI) não são seção da vitrine: em loja
  // real eles inflavam a IR e geravam dezenas de perguntas falsas.
  return (
    /(Icon|Button|Skeleton|Spinner|Loading|Label|Badge|Avatar|Separator|Divider|Toast|Wrapper)$/.test(name) ||
    /^Logo/.test(name) ||
    /^(Transition|TransitionChild|Dialog|DialogPanel|DialogTitle|Popover|PopoverPanel|Menu|MenuItems|Listbox|Combobox|Disclosure|Tab|TabPanel|Toaster|Toast|Logo|Price|LoadingDots)$/.test(
      name,
    )
  );
}

function dirname(path: string): string {
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(0, i) : "";
}

function joinPath(base: string, rest: string): string {
  const parts: string[] = [];
  for (const part of `${base}/${rest}`.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

/** Segmento de rota Next → segmento de URL (null = fora da URL / não é página). */
function urlSegment(segment: string): string | null {
  if (segment.startsWith("_")) return null; // pasta privada: não é rota
  if (segment.startsWith("@")) return null; // parallel route: não é página própria
  const intercept = /^\(\.+\)(.+)$/.exec(segment);
  if (intercept?.[1]) return urlSegment(intercept[1]);
  if (/^\(.+\)$/.test(segment)) return ""; // route group: some da URL
  const dynamic = /^\[\[?\.\.\.(.+)\]\]?$/.exec(segment) ?? /^\[(.+)\]$/.exec(segment);
  if (dynamic?.[1]) return `[${dynamic[1]}]`;
  return segment;
}

interface RouteInfo {
  /** Pasta raiz do roteador, ex.: "app", "src/app", "pages". */
  root: string;
  url: string;
  view: string;
  dynamicSegments: string[];
}

function routeInfo(path: string, router: "app" | "pages"): RouteInfo | null {
  if (!JSX_FILE.test(path)) return null;
  const parts = path.split("/");
  const fileName = parts[parts.length - 1] ?? "";
  const rootIndex = parts.lastIndexOf(router);
  if (rootIndex < 0 || rootIndex === parts.length - 1) return null;
  // app/pages precisa estar na raiz ou em src/ (ou raiz de monorepo apps/*).
  const prefix = parts.slice(0, rootIndex);
  if (prefix.length > 0 && prefix[prefix.length - 1] !== "src" && prefix.length > 2) return null;

  let segments = parts.slice(rootIndex + 1, -1);
  if (router === "app") {
    if (!/^page\.(tsx|jsx)$/.test(fileName)) return null;
  } else {
    if (segments[0] === "api") return null; // pages/api é backend, não página
    const base = fileName.replace(/\.(tsx|jsx)$/, "");
    if (base.startsWith("_")) return null; // _app/_document/_error
    if (base !== "index") segments = [...segments, base];
  }

  const urlParts: string[] = [];
  const dynamicSegments: string[] = [];
  for (const segment of segments) {
    const mapped = urlSegment(segment);
    if (mapped === null) return null;
    if (!mapped) continue;
    urlParts.push(mapped);
    if (mapped.startsWith("[")) dynamicSegments.push(mapped.slice(1, -1));
  }
  const url = urlParts.length ? `/${urlParts.join("/")}` : "/";
  return {
    root: parts.slice(0, rootIndex + 1).join("/"),
    url,
    view: urlParts.length ? urlParts.join("/") : "home",
    dynamicSegments,
  };
}

function isLayoutFile(path: string, router: "app" | "pages"): boolean {
  if (!JSX_FILE.test(path)) return false;
  const parts = path.split("/");
  const fileName = parts[parts.length - 1] ?? "";
  if (router === "app") return /^layout\.(tsx|jsx)$/.test(fileName) && parts.includes("app");
  return /^_app\.(tsx|jsx)$/.test(fileName) && parts.includes("pages");
}

interface ImportInfo {
  spec: string;
  /** Nome exportado na origem ("default" para import padrão). */
  original: string;
}

function parseImports(content: string): Map<string, ImportInfo> {
  const imports = new Map<string, ImportInfo>();
  const addNamed = (clause: string, spec: string): void => {
    for (const raw of clause.split(",")) {
      const item = raw.trim().replace(/^type\s+/, "");
      if (!item) continue;
      const alias = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(item);
      if (alias?.[1] && alias[2]) imports.set(alias[2], { spec, original: alias[1] });
      else if (/^[A-Za-z_$][\w$]*$/.test(item)) imports.set(item, { spec, original: item });
    }
  };
  for (const m of content.matchAll(/import\s+(type\s+)?([\s\S]*?)\s+from\s+["']([^"']+)["']/g)) {
    if (m[1]) continue; // import type: não é componente
    const clause = (m[2] ?? "").trim();
    const spec = m[3] ?? "";
    if (!clause || clause.includes(";") || clause.includes("(")) continue;
    const namespace = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(clause);
    if (namespace?.[1]) imports.set(namespace[1], { spec, original: "*" });
    const braces = /\{([\s\S]*)\}/.exec(clause);
    if (braces?.[1]) addNamed(braces[1], spec);
    const head = clause.replace(/\{[\s\S]*\}/, "").replace(/\*\s+as\s+[A-Za-z_$][\w$]*/, "");
    const defaultName = /([A-Za-z_$][\w$]*)/.exec(head)?.[1];
    if (defaultName) imports.set(defaultName, { spec, original: "default" });
  }
  // const X = lazy(() => import("./X")) / dynamic(() => import("./X"))
  for (const m of content.matchAll(
    /(?:const|let|var)\s+([A-Z][\w$]*)\s*=\s*(?:lazy|dynamic)\s*\(\s*\(\)\s*=>\s*import\(\s*["']([^"']+)["']\s*\)/g,
  )) {
    if (m[1] && m[2]) imports.set(m[1], { spec: m[2], original: "default" });
  }
  return imports;
}

/** Alias de paths do tsconfig.json (ex.: "@/*": ["./src/*"]). */
function tsconfigAliases(files: ScannedFile[]): Array<{ prefix: string; targets: string[] }> {
  const aliases: Array<{ prefix: string; targets: string[] }> = [];
  for (const file of files) {
    if (!/(^|\/)tsconfig(\.[^.]+)?\.json$/.test(file.path)) continue;
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(file.content) as Record<string, unknown>;
    } catch {
      try {
        const cleaned = file.content
          .replace(/\/\/[^\n]*/g, "")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/,(\s*[}\]])/g, "$1");
        parsed = JSON.parse(cleaned) as Record<string, unknown>;
      } catch {
        parsed = null;
      }
    }
    const options = parsed?.["compilerOptions"];
    if (typeof options !== "object" || options === null) continue;
    const record = options as Record<string, unknown>;
    const baseUrl = typeof record["baseUrl"] === "string" ? record["baseUrl"] : ".";
    const baseDir = joinPath(dirname(file.path), baseUrl);
    const paths = record["paths"];
    if (typeof paths !== "object" || paths === null) continue;
    for (const [pattern, targets] of Object.entries(paths as Record<string, unknown>)) {
      if (!Array.isArray(targets)) continue;
      const mapped = targets
        .filter((t): t is string => typeof t === "string")
        .map((t) => joinPath(baseDir, t.replace(/\*$/, "")));
      if (mapped.length) aliases.push({ prefix: pattern.replace(/\*$/, ""), targets: mapped });
    }
  }
  return aliases.sort((a, b) => b.prefix.length - a.prefix.length);
}

class Resolver {
  private readonly byPath: Map<string, ScannedFile>;
  private readonly aliases: Array<{ prefix: string; targets: string[] }>;

  constructor(files: ScannedFile[]) {
    this.byPath = new Map(files.map((f) => [f.path, f]));
    this.aliases = tsconfigAliases(files);
  }

  private tryPath(base: string): ScannedFile | null {
    const clean = base.replace(/^\//, "").replace(/\/$/, "");
    if (!clean) return null;
    const direct = this.byPath.get(clean);
    if (direct && /\.(tsx|jsx|ts|js)$/.test(direct.path)) return direct;
    for (const ext of RESOLVE_EXTENSIONS) {
      const hit = this.byPath.get(`${clean}${ext}`);
      if (hit) return hit;
    }
    for (const ext of RESOLVE_EXTENSIONS) {
      const hit = this.byPath.get(`${clean}/index${ext}`);
      if (hit) return hit;
    }
    return null;
  }

  /** Resolve um import para o arquivo do componente, ou null (pacote externo). */
  resolve(spec: string, fromFile: string): ScannedFile | null {
    const bases: string[] = [];
    for (const alias of this.aliases) {
      if (spec.startsWith(alias.prefix)) {
        const rest = spec.slice(alias.prefix.length);
        for (const target of alias.targets) bases.push(joinPath(target, rest));
      }
    }
    if (spec.startsWith("@/") || spec.startsWith("~/")) {
      const rest = spec.slice(2);
      bases.push(rest, joinPath("src", rest));
    } else if (spec.startsWith("./") || spec.startsWith("../")) {
      bases.push(joinPath(dirname(fromFile), spec));
    } else if (spec.startsWith("/")) {
      bases.push(spec.slice(1));
    } else {
      // Import "pelado" pode ser alias sem @ (components/Header) ou pacote.
      bases.push(spec, joinPath("src", spec));
    }
    for (const base of bases) {
      const hit = this.tryPath(base);
      if (hit) return hit;
    }
    return null;
  }
}

/** Trecho do arquivo onde o componente é definido (para conteúdo/evidência). */
function componentSlice(
  content: string,
  names: string[],
  allowDefaultFallback = false,
): { html: string; index: number } | null {
  let best: number | null = null;
  for (const name of names) {
    if (!name || name === "default" || name === "*") continue;
    const pattern = new RegExp(
      `(?:export\\s+(?:default\\s+)?)?(?:function|class)\\s+${name}\\b|(?:export\\s+)?(?:const|let|var)\\s+${name}\\s*[:=]`,
    );
    const m = pattern.exec(content);
    if (m && (best === null || m.index < best)) best = m.index;
  }
  if (best === null) {
    if (!allowDefaultFallback) return null;
    const fallback = /export\s+default\s+(?:function|class|\(|async)/.exec(content);
    if (!fallback) return null;
    best = fallback.index;
  }
  const rest = content.slice(best + 10);
  const next = /\n(?:export\s+(?:default\s+)?(?:function|class|const|let|var|interface|type)\s+[A-Za-z_$]|function\s+[A-Z]|const\s+[A-Z][\w$]*\s*[:=])/.exec(
    rest,
  );
  const end = next ? best + 10 + next.index : content.length;
  return { html: content.slice(best, end), index: best };
}

/** Segue re-export de barrel (components/index.tsx → ./ProductCard). */
function followBarrel(
  file: ScannedFile,
  original: string,
  resolver: Resolver,
  depth: number,
): { file: ScannedFile; original: string } {
  if (depth > 3) return { file, original };
  if (componentSlice(file.content, [original])) return { file, original };
  if (original === "default" && /export\s+default\b/.test(file.content)) return { file, original };
  for (const m of file.content.matchAll(/export\s+(?:type\s+)?\{([\s\S]*?)\}\s+from\s+["']([^"']+)["']/g)) {
    const clause = m[1] ?? "";
    const spec = m[2] ?? "";
    for (const raw of clause.split(",")) {
      const item = raw.trim().replace(/^type\s+/, "");
      const alias = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(item);
      const exported = alias?.[2] ?? item;
      const sourceName = alias?.[1] ?? item;
      if (exported === original || (original === "default" && exported === "default")) {
        const target = resolver.resolve(spec, file.path);
        if (target) return followBarrel(target, sourceName, resolver, depth + 1);
      }
    }
  }
  for (const m of file.content.matchAll(/export\s+\*\s+from\s+["']([^"']+)["']/g)) {
    const target = m[1] ? resolver.resolve(m[1], file.path) : null;
    if (target && componentSlice(target.content, [original])) {
      return followBarrel(target, original, resolver, depth + 1);
    }
  }
  return { file, original };
}

interface JsxUsage {
  /** Nome como usado, ex.: ProductCard ou Foo.Bar. */
  name: string;
  root: string;
  index: number;
  tagText: string;
}

function jsxUsages(content: string): JsxUsage[] {
  const usages: JsxUsage[] = [];
  // Depois do nome precisa vir atributo, ">" ou "/>": isso separa JSX de
  // generic/comparação (Promise<Metadata>, FormEvent<HTMLFormElement>, a < B > c).
  const pattern =
    /<([A-Z][A-Za-z0-9_$]*(?:\.[A-Z][A-Za-z0-9_$]*)?)(?=(?:\s+[A-Za-z_$][\w$-]*(?:\s|=|\/?>)|\s*\{\.\.\.|\s*\/?>))/g;
  for (const m of content.matchAll(pattern)) {
    const name = m[1] ?? "";
    const index = m.index ?? 0;
    // Generic grudado num identificador: useState<Produto>, Array<Item>.
    if (/[A-Za-z0-9_$]/.test(content[index - 1] ?? "")) continue;
    // Fecha a tag respeitando chaves/aspas: <Comp prop={{ a: 1 }} />.
    let depth = 0;
    let quote = "";
    let end = Math.min(content.length, index + 400);
    for (let i = index; i < Math.min(content.length, index + 400); i += 1) {
      const ch = content[i] ?? "";
      if (quote) {
        if (ch === quote) quote = "";
      } else if (ch === '"' || ch === "'" || ch === "`") quote = ch;
      else if (ch === "{") depth += 1;
      else if (ch === "}") depth = Math.max(0, depth - 1);
      else if (ch === ">" && depth === 0) {
        end = i + 1;
        break;
      }
    }
    usages.push({ name, root: name.split(".")[0] ?? name, index, tagText: content.slice(index, end) });
  }
  return usages;
}

/** Nome canônico p/ deduplicar componente × bloco semântico equivalente. */
function canonicalSectionName(name: string): string {
  const slug = slugify(name);
  if (/header|topo|cabecalho|navbar/.test(slug) || slug === "menu" || slug === "nav") return "header";
  if (/footer|rodape/.test(slug)) return "footer";
  if (/product-card|produto-card|card-produto/.test(slug)) return "product-card";
  if (/newsletter|assinatura/.test(slug)) return "newsletter";
  return slug;
}

interface SectionEntry {
  draft: FrontendSectionDraft;
  /** 0 = herdado antes do conteúdo, 1 = página, 2 = herdado depois. */
  group: number;
  order: number;
  seq: number;
  isComponent: boolean;
}

interface PageBuilder {
  entries: SectionEntry[];
  visited: Set<string>;
  seq: number;
}

function addComponentUsage(
  builder: PageBuilder,
  usage: JsxUsage,
  sourceFile: ScannedFile,
  resolver: Resolver,
  group: number,
  order: number,
  depth: number,
): void {
  if (isKnownPrimitive(usage.root)) return;
  const imports = parseImports(sourceFile.content);
  const info = imports.get(usage.root);
  const member = usage.name.includes(".") ? (usage.name.split(".")[1] ?? "") : "";

  let draft: FrontendSectionDraft | null = null;
  let expandFile: ScannedFile | null = null;
  let expandHtml = "";

  if (info) {
    const resolved = resolver.resolve(info.spec, sourceFile.path);
    if (resolved) {
      const followed = followBarrel(resolved, member || info.original, resolver, 0);
      const key = `file:${followed.file.path}:${followed.original}:${member}`;
      if (builder.visited.has(key)) return;
      builder.visited.add(key);
      const slice =
        componentSlice(
          followed.file.content,
          [followed.original, usage.root, member],
          followed.original === "default",
        ) ??
        ({ html: followed.file.content, index: 0 } as const);
      const displayName =
        followed.original !== "default" && followed.original !== "*" ? followed.original : usage.name;
      draft = {
        name: componentSectionName(displayName),
        kind: "component",
        file: followed.file.path,
        index: slice.index,
        html: slice.html,
        includes: [usage.name],
        candidateReuse: true,
        sourceContent: followed.file.content,
      };
      expandFile = followed.file;
      expandHtml = slice.html;
    } else {
      // Pacote externo não resolvido: seção curta, classificação normal.
      const key = `external:${info.spec}:${usage.name}`;
      if (builder.visited.has(key)) return;
      builder.visited.add(key);
      draft = {
        name: componentSectionName(usage.name.replace(".", "-")),
        kind: "component",
        file: sourceFile.path,
        index: usage.index,
        html: usage.tagText,
        includes: [usage.name],
        sourceContent: sourceFile.content,
      };
    }
  } else {
    // Componente definido no próprio arquivo da página/layout.
    const slice = componentSlice(sourceFile.content, [usage.root]);
    if (!slice) return; // PascalCase desconhecido (prop/global): ignora
    const key = `local:${sourceFile.path}:${usage.root}`;
    if (builder.visited.has(key)) return;
    builder.visited.add(key);
    draft = {
      name: componentSectionName(usage.name.replace(".", "-")),
      kind: "component",
      file: sourceFile.path,
      index: slice.index,
      html: slice.html,
      includes: [usage.name],
      candidateReuse: true,
      sourceContent: sourceFile.content,
    };
    expandFile = sourceFile;
    expandHtml = slice.html;
  }

  builder.seq += 1;
  builder.entries.push({ draft, group, order, seq: builder.seq, isComponent: true });

  // Subcomponentes usados dentro do componente (Footer → Newsletter).
  if (expandFile && depth < 3) {
    for (const sub of jsxUsages(expandHtml)) {
      addComponentUsage(builder, sub, expandFile, resolver, group, order, depth + 1);
    }
  }
}

function addSemanticDrafts(
  builder: PageBuilder,
  file: ScannedFile,
  groupOf: (draft: FrontendSectionDraft) => number | null,
): void {
  for (const draft of semanticSectionDrafts(file.content, file.path)) {
    const group = groupOf(draft);
    if (group === null) continue;
    builder.seq += 1;
    builder.entries.push({
      draft: { ...draft, sourceContent: file.content },
      group,
      order: draft.index,
      seq: builder.seq,
      isComponent: false,
    });
  }
}

/** Seções herdadas de layout/_app: o que fica antes/depois do conteúdo. */
function addInheritedSections(
  builder: PageBuilder,
  layoutFile: ScannedFile,
  resolver: Resolver,
): void {
  const content = layoutFile.content;
  const childrenAt = (() => {
    const returnAt = content.search(/\breturn\b/);
    const from = returnAt >= 0 ? returnAt : 0;
    const m = /\{\s*(?:props\.)?children\s*\}|<Component(?=[\s/>])/.exec(content.slice(from));
    return m ? from + m.index : content.length;
  })();
  const groupOfIndex = (index: number): number => (index < childrenAt ? 0 : 2);

  for (const usage of jsxUsages(content)) {
    if (usage.root === "Component") continue;
    addComponentUsage(builder, usage, layoutFile, resolver, groupOfIndex(usage.index), usage.index, 0);
  }
  addSemanticDrafts(builder, layoutFile, (draft) => {
    if (/\{\s*(?:props\.)?children\s*\}|<Component(?=[\s/>])/.test(draft.html)) return null;
    return groupOfIndex(draft.index);
  });
}

function finalizeSections(builder: PageBuilder): FrontendSectionDraft[] {
  const components = builder.entries.filter((e) => e.isComponent);
  const kept: SectionEntry[] = [];
  for (const entry of builder.entries) {
    if (!entry.isComponent) {
      // Bloco semântico equivalente a um componente já coletado: funde o
      // conteúdo inline no componente e não duplica a seção.
      const canonical = canonicalSectionName(entry.draft.name);
      const twin = components.find((c) => canonicalSectionName(c.draft.name) === canonical);
      if (twin) {
        if (!twin.draft.html.includes(entry.draft.html)) {
          twin.draft = { ...twin.draft, html: `${twin.draft.html}\n${entry.draft.html}` };
        }
        continue;
      }
    }
    kept.push(entry);
  }
  return kept
    .sort((a, b) => a.group - b.group || a.order - b.order || a.seq - b.seq)
    .map((e) => e.draft);
}

/** Objeto literal balanceado a partir do "{" em `start` (respeita strings). */
function balancedObject(content: string, start: number): string | null {
  if (content[start] !== "{") return null;
  let depth = 0;
  let quote = "";
  for (let i = start; i < content.length; i += 1) {
    const ch = content[i] ?? "";
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return content.slice(start, i + 1);
    }
  }
  return null;
}

function stringLiteralAt(text: string, index: number): string | undefined {
  const quote = text[index] ?? "";
  if (quote !== '"' && quote !== "'" && quote !== "`") return undefined;
  let out = "";
  for (let i = index + 1; i < text.length; i += 1) {
    const ch = text[i] ?? "";
    if (ch === "\\") {
      const next = text[i + 1] ?? "";
      out += next === "n" ? "\n" : next;
      i += 1;
    } else if (ch === quote) {
      return out.includes("${") ? undefined : out;
    } else out += ch;
  }
  return undefined;
}

function seoField(objectText: string, field: string): string | undefined {
  const m = new RegExp(`\\b${field}\\s*:\\s*`).exec(objectText);
  if (!m) return undefined;
  const at = m.index + m[0].length;
  const literal = stringLiteralAt(objectText, at);
  if (literal) return literal;
  if (objectText[at] === "{") {
    const inner = balancedObject(objectText, at);
    if (inner) {
      return seoField(inner, "default") ?? seoField(inner, "absolute") ?? seoField(inner, "template");
    }
  }
  return undefined;
}

function seoOf(content: string): { title?: string; metaDescription?: string } {
  let title: string | undefined;
  let metaDescription: string | undefined;

  const metadata = /export\s+const\s+metadata(?:\s*:\s*[^=;]+)?=\s*\{/.exec(content);
  if (metadata) {
    const objectText = balancedObject(content, metadata.index + metadata[0].length - 1);
    if (objectText) {
      title = seoField(objectText, "title");
      metaDescription = seoField(objectText, "description");
      if (!title || !metaDescription) {
        const og = /\bopenGraph\s*:\s*\{/.exec(objectText);
        const ogText = og ? balancedObject(objectText, og.index + og[0].length - 1) : null;
        if (ogText) {
          title = title ?? seoField(ogText, "title");
          metaDescription = metaDescription ?? seoField(ogText, "description");
        }
      }
    }
  }

  if (!title || !metaDescription) {
    const gen = /generateMetadata/.exec(content);
    if (gen) {
      const window = content.slice(gen.index, gen.index + 3000);
      const ret = /return\s*\(?\s*\{|=>\s*\(?\s*\{/.exec(window);
      if (ret) {
        const objectText = balancedObject(window, ret.index + ret[0].length - 1);
        if (objectText) {
          title = title ?? seoField(objectText, "title");
          metaDescription = metaDescription ?? seoField(objectText, "description");
        }
      }
    }
  }

  if (!title) {
    const headTitle = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(content);
    const text = headTitle?.[1] ? stripMarkup(headTitle[1]) : "";
    if (text) title = text;
  }
  if (!metaDescription) {
    const meta =
      /<meta[^>]*\bname=["']description["'][^>]*\bcontent=["']([^"']*)["']/i.exec(content) ??
      /<meta[^>]*\bcontent=["']([^"']*)["'][^>]*\bname=["']description["']/i.exec(content);
    if (meta?.[1]) metaDescription = meta[1];
  }

  const seo: { title?: string; metaDescription?: string } = {};
  if (title) seo.title = title;
  if (metaDescription) seo.metaDescription = metaDescription;
  return seo;
}

/** h1 com expressão JSX e fallback literal: {produto.nome ?? "Produto"}. */
function dynamicH1(content: string): string | undefined {
  const m = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(content);
  if (!m?.[1]) return undefined;
  const literal = /["'`]([^"'`]{3,})["'`]/.exec(m[1]);
  return literal?.[1]?.trim() || undefined;
}

interface PageCandidate {
  file: ScannedFile;
  url: string;
  view: string;
  dynamicSegments: string[];
  /** Menor = maior prioridade quando duas rotas reivindicam a mesma URL. */
  priority: number;
  evidenceDetail: string;
  layoutFiles: ScannedFile[];
  layoutLabel?: string;
  confidence: number;
  /** Arquivo onde os imports da página são resolvidos (React Router). */
  importSource?: ScannedFile;
  /** Componente da rota (React Router): conteúdo vem dele, não do arquivo. */
  componentName?: string;
}

/** Arquivo/trecho do componente de uma rota React Router, se resolvível. */
function resolveRouteComponent(
  candidate: PageCandidate,
  resolver: Resolver,
): { file: ScannedFile; html: string; index: number } | null {
  if (!candidate.componentName || !candidate.importSource) return null;
  const info = parseImports(candidate.importSource.content).get(candidate.componentName);
  if (info) {
    const resolved = resolver.resolve(info.spec, candidate.importSource.path);
    if (!resolved) return null;
    const followed = followBarrel(resolved, info.original, resolver, 0);
    const slice =
      componentSlice(followed.file.content, [followed.original, candidate.componentName], followed.original === "default") ??
      ({ html: followed.file.content, index: 0 } as const);
    return { file: followed.file, html: slice.html, index: slice.index };
  }
  const slice = componentSlice(candidate.importSource.content, [candidate.componentName]);
  return slice ? { file: candidate.importSource, html: slice.html, index: slice.index } : null;
}

function buildPageDraft(candidate: PageCandidate, resolver: Resolver): FrontendPageDraft {
  const type: PageType = pageTypeFromUrlOrName(candidate.url);
  const builder: PageBuilder = { entries: [], visited: new Set(), seq: 0 };
  const inherit = type !== "checkout" && type !== "admin";

  if (inherit) {
    for (const layoutFile of candidate.layoutFiles) {
      addInheritedSections(builder, layoutFile, resolver);
    }
  }

  let effectiveContent = candidate.file.content;
  if (candidate.componentName && candidate.importSource) {
    // React Router: o componente resolvido é a página; as seções são os
    // blocos/componentes de dentro dele, como numa página app/pages.
    const resolved = resolveRouteComponent(candidate, resolver);
    if (resolved) {
      effectiveContent = resolved.html;
      for (const usage of jsxUsages(resolved.html)) {
        addComponentUsage(builder, usage, resolved.file, resolver, 1, resolved.index + usage.index, 0);
      }
      for (const draft of semanticSectionDrafts(resolved.html, resolved.file.path)) {
        builder.seq += 1;
        builder.entries.push({
          draft: { ...draft, index: resolved.index + draft.index, sourceContent: resolved.file.content },
          group: 1,
          order: resolved.index + draft.index,
          seq: builder.seq,
          isComponent: false,
        });
      }
    }
    if (builder.entries.length === 0) {
      const usage: JsxUsage = {
        name: candidate.componentName,
        root: candidate.componentName,
        index: Math.max(0, candidate.file.content.indexOf(candidate.componentName)),
        tagText: `<${candidate.componentName} />`,
      };
      addComponentUsage(builder, usage, candidate.importSource, resolver, 1, 0, 0);
    }
  } else {
    for (const usage of jsxUsages(candidate.file.content)) {
      addComponentUsage(builder, usage, candidate.file, resolver, 1, usage.index, 0);
    }
    addSemanticDrafts(builder, candidate.file, () => 1);
  }

  const sections = finalizeSections(builder);
  const seo = seoOf(effectiveContent);
  const h1 =
    headingsOf(effectiveContent, "h1")[0] ??
    sections.flatMap((s) => headingsOf(s.html, "h1"))[0] ??
    dynamicH1(effectiveContent) ??
    sections.flatMap((s) => dynamicH1(s.html) ?? [])[0];
  const analyticsEvents = [
    ...analyticsEventsOf(effectiveContent),
    ...sections.flatMap((s) => analyticsEventsOf(s.html)),
  ];

  const draft: FrontendPageDraft = {
    view: candidate.view,
    url: candidate.url,
    type,
    file: candidate.file.path,
    content: effectiveContent,
    confidence: type === "other" ? Math.min(candidate.confidence, 0.55) : candidate.confidence,
    evidenceDetail: candidate.evidenceDetail,
    sections,
    analyticsEvents,
  };
  if (candidate.layoutLabel) draft.layout = candidate.layoutLabel;
  if (seo.title) draft.title = seo.title;
  if (seo.metaDescription) draft.metaDescription = seo.metaDescription;
  if (h1) draft.h1 = h1;
  return draft;
}

/** Layouts do app router que envolvem a página (raiz → folha). */
function appLayoutsFor(page: ScannedFile, root: string, files: ScannedFile[]): ScannedFile[] {
  const pageDir = dirname(page.path);
  const layouts = files
    .filter((f) => isLayoutFile(f.path, "app") && f.path.startsWith(`${root}/`) || f.path === `${root}/layout.tsx` || f.path === `${root}/layout.jsx`)
    .filter((f) => {
      const dir = dirname(f.path);
      return pageDir === dir || pageDir.startsWith(`${dir}/`);
    })
    .sort((a, b) => a.path.length - b.path.length);
  return layouts;
}

interface ReactRouteHit {
  url: string;
  componentName: string;
  index: number;
}

function reactRouterHits(file: ScannedFile): ReactRouteHit[] {
  const hits: ReactRouteHit[] = [];
  const content = file.content;

  // <Route path="..." element={<Comp />} /> (ordem de atributos livre)
  for (const m of content.matchAll(/<Route(?=[\s/>])/g)) {
    const start = m.index ?? 0;
    let depth = 0;
    let quote = "";
    let end = content.length;
    let selfClosing = false;
    for (let i = start; i < content.length; i += 1) {
      const ch = content[i] ?? "";
      if (quote) {
        if (ch === quote) quote = "";
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "{") depth += 1;
      else if (ch === "}") depth = Math.max(0, depth - 1);
      else if (ch === ">" && depth === 0) {
        end = i + 1;
        selfClosing = content[i - 1] === "/";
        break;
      }
    }
    const tag = content.slice(start, end);
    if (!selfClosing && /<Route(?=[\s/>])/.test(content.slice(end, end + 2000))) {
      continue; // rota-pai de layout com rotas aninhadas, não é página
    }
    const pathAttr = /\bpath\s*=\s*(?:["']([^"']*)["']|\{\s*["']([^"']*)["']\s*\})/.exec(tag);
    const isIndex = /\bindex\b/.test(tag) && !pathAttr;
    const element =
      /\b(?:element|component)\s*=\s*\{\s*<\s*([A-Z][\w$]*)/.exec(tag) ??
      /\b(?:element|component)\s*=\s*\{\s*([A-Z][\w$]*)\s*\}/.exec(tag);
    const url = pathAttr?.[1] ?? pathAttr?.[2] ?? (isIndex ? "/" : undefined);
    if (url !== undefined && element?.[1]) {
      hits.push({ url: url.startsWith("/") ? url : `/${url}`, componentName: element[1], index: start });
    }
  }

  // Objetos: { path: "...", element: <Comp /> } / { path: "...", component: Comp }
  for (const m of content.matchAll(/\bpath\s*:\s*["'`]([^"'`]+)["'`]/g)) {
    const start = m.index ?? 0;
    const after = content.slice(start, start + 500);
    const element = /\b(?:element|component)\s*:\s*(?:<\s*)?([A-Z][\w$]*)/.exec(after);
    if (!element?.[1]) continue;
    const between = after.slice(0, element.index);
    if (/\bpath\s*:/.test(between.slice(10)) || /\bchildren\s*:/.test(between)) continue;
    const url = m[1] ?? "";
    hits.push({
      url: url.startsWith("/") ? url : `/${url}`,
      componentName: element[1],
      index: start,
    });
  }
  for (const m of content.matchAll(/\bindex\s*:\s*true\b/g)) {
    const start = m.index ?? 0;
    const after = content.slice(start, start + 500);
    const element = /\b(?:element|component)\s*:\s*(?:<\s*)?([A-Z][\w$]*)/.exec(after);
    if (element?.[1]) hits.push({ url: "/", componentName: element[1], index: start });
  }

  // :param do React Router vira [param] na URL da IR.
  return hits.map((hit) => ({
    ...hit,
    url: hit.url.replace(/:([A-Za-z0-9_]+)/g, "[$1]").replace(/\/\*$/, "/[...rest]"),
  }));
}

/**
 * Tokens via base compartilhada, sem derrubar a leitura inteira se a
 * extração falhar num arquivo (ex.: tailwind.config com borderRadius):
 * nesse caso, tenta de novo só com os arquivos de estilo.
 */
function safeTokens(files: ScannedFile[]): ReturnType<typeof parseDesignTokens> {
  try {
    return parseDesignTokens(files);
  } catch {
    return parseDesignTokens(files.filter((f) => !/tailwind\.config\./.test(f.path)));
  }
}

function supportsReact(context: ReaderContext): boolean {
  const deps = packageDeps(context.files);
  if (!deps.has("next") && !deps.has("react")) return false;
  const jsxFiles = context.files.filter((f) => JSX_FILE.test(f.path));
  if (jsxFiles.length === 0) return false; // ex.: Laravel+Vue, sem .tsx/.jsx
  return jsxFiles.some(
    (f) =>
      routeInfo(f.path, "app") !== null ||
      routeInfo(f.path, "pages") !== null ||
      /from\s+["'](?:react|next)(?:\/[^"']*)?["']/.test(f.content) ||
      /<[A-Z][A-Za-z0-9_$]*(?=[\s/>])/.test(f.content) ||
      /<[a-z][a-z0-9-]*(?:\s[^>]*)?>/.test(f.content),
  );
}

function readReact(context: ReaderContext): ReaderFragment {
  if (!supportsReact(context)) {
    return {
      pages: [],
      sections: [],
      integrations: [],
      tokens: { colors: {}, fonts: {}, radii: {}, spacing: {}, breakpoints: [], cssVariables: {}, evidence: [] },
      questions: [],
    };
  }
  const files = context.files;
  const resolver = new Resolver(files);
  const candidates: PageCandidate[] = [];
  const deps = packageDeps(files);
  const hasReactRouter =
    [...deps].some((d) => d.startsWith("react-router")) ||
    files.some((f) => /from\s+["']react-router/.test(f.content));
  // Sem Next e com React Router, src/pages/* são componentes de rota,
  // não pages router.
  const useFileRouters = deps.has("next") || !hasReactRouter;

  for (const file of useFileRouters ? files : []) {
    const app = routeInfo(file.path, "app");
    if (app) {
      const layouts = appLayoutsFor(file, app.root, files);
      const candidate: PageCandidate = {
        file,
        url: app.url,
        view: app.view,
        dynamicSegments: app.dynamicSegments,
        priority: 0,
        evidenceDetail: `Rota app router (Next) ${app.url} em ${file.path}`,
        layoutFiles: layouts,
        confidence: 0.9,
      };
      const nearest = layouts[layouts.length - 1];
      if (nearest) candidate.layoutLabel = nearest.path;
      candidates.push(candidate);
      continue;
    }
    const pages = routeInfo(file.path, "pages");
    if (pages) {
      const appFile = files.find(
        (f) => isLayoutFile(f.path, "pages") && dirname(f.path) === pages.root,
      );
      const candidate: PageCandidate = {
        file,
        url: pages.url,
        view: pages.view,
        dynamicSegments: pages.dynamicSegments,
        priority: 1,
        evidenceDetail: `Rota pages router (Next) ${pages.url} em ${file.path}`,
        layoutFiles: appFile ? [appFile] : [],
        confidence: 0.9,
      };
      if (appFile) candidate.layoutLabel = appFile.path;
      candidates.push(candidate);
    }
  }

  // React Router: só URLs que app/pages router não cobrem.
  const covered = new Set(candidates.map((c) => c.url));
  for (const file of files) {
    if (!/\.(tsx|jsx|ts|js)$/.test(file.path)) continue;
    if (!/react-router|<Route(?=[\s/>])|\bpath\s*:/.test(file.content)) continue;
    for (const hit of reactRouterHits(file)) {
      if (covered.has(hit.url)) continue;
      covered.add(hit.url);
      const view = hit.url === "/" ? "home" : hit.url.replace(/^\//, "");
      candidates.push({
        file,
        url: hit.url,
        view,
        dynamicSegments: [...hit.url.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1] ?? ""),
        priority: 2,
        evidenceDetail: `Rota React Router ${hit.url} → <${hit.componentName} /> em ${file.path}:${lineAt(file.content, hit.index)}`,
        layoutFiles: [],
        confidence: 0.8,
        importSource: file,
        componentName: hit.componentName,
      });
    }
  }

  // URL reivindicada por duas rotas: mantém a de maior prioridade e pergunta.
  const questions: HumanQuestion[] = [];
  const byUrl = new Map<string, PageCandidate[]>();
  for (const candidate of candidates) {
    const list = byUrl.get(candidate.url) ?? [];
    list.push(candidate);
    byUrl.set(candidate.url, list);
  }
  const kept: PageCandidate[] = [];
  for (const [url, list] of byUrl) {
    const sorted = [...list].sort(
      (a, b) => a.priority - b.priority || a.file.path.localeCompare(b.file.path),
    );
    const winner = sorted[0];
    if (!winner) continue;
    kept.push(winner);
    if (sorted.length > 1) {
      questions.push({
        id: `q:rota-duplicada:${slugify(url) || "home"}`,
        topic: `rota:${url}`,
        question: `A URL ${url} é reivindicada por mais de uma rota (${sorted.map((c) => c.file.path).join(", ")}). Qual delas vale na loja nova?`,
        reason: "Duas rotas React/Next apontam para a mesma URL; mantida a de maior prioridade (app router > pages router > React Router).",
        confidence: 0.5,
        evidence: sorted.map((c) => ({
          file: c.file.path,
          line: 1,
          detail: c.evidenceDetail,
        })),
      });
    }
  }

  // Rota dinâmica sem entidade reconhecível (ex.: /[slug], /coisas/[id]).
  for (const candidate of kept) {
    if (candidate.dynamicSegments.length === 0) continue;
    const recognizable = /(produtos?|products?|categorias?|categories|colecoes|collections|blog|paginas?|pages?|search|busca)/.test(
      candidate.url,
    );
    if (!recognizable) {
      questions.push({
        id: `q:rota-dinamica:${slugify(candidate.view)}`,
        topic: `rota:${candidate.url}`,
        question: `A rota dinâmica ${candidate.url} não deixa claro qual entidade ela mostra (produto, categoria, página institucional?). O que ela vira na loja nova?`,
        reason: "Segmento dinâmico sem nome de entidade reconhecível na URL.",
        confidence: 0.55,
        evidence: [{ file: candidate.file.path, line: 1, detail: candidate.evidenceDetail }],
      });
    }
  }

  const drafts = kept
    .sort((a, b) => a.url.localeCompare(b.url))
    .map((candidate) => buildPageDraft(candidate, resolver));
  const finalized = finalizeFrontendPages(drafts, "React/Next");

  return {
    pages: finalized.pages,
    sections: finalized.sections,
    integrations: detectFrontendIntegrations(files),
    tokens: safeTokens(files),
    questions: [...finalized.questions, ...questions].sort((a, b) => a.id.localeCompare(b.id)),
  };
}

export const reactReader: StoreReader = {
  id: "react-next-ts",
  name: "Leitor de apresentação React/Next (TypeScript determinístico)",
  capabilities: [
    {
      dimension: "frontend",
      technology: "react-next",
      extracts: [
        "páginas (app router, pages router e React Router)",
        "seções/componentes classificados e candidatos a reaproveitamento",
        "conteúdo",
        "formulários/interações",
        "SEO (metadata/generateMetadata/Head/h1)",
        "tokens de cor/fonte/raio/espaçamento e breakpoints",
        "integrações e eventos de analytics",
      ],
      depth: "heuristica-textual",
    },
  ],
  supports: supportsReact,
  read: readReact,
};

/** Alias para quem integra pelo nome do framework. */
export const reactNextReader: StoreReader = reactReader;
