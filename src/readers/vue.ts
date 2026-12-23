import type { ScannedFile } from "../scanner";
import type { DesignTokens, HumanQuestion, PageType } from "../store-ir-v1";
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
  textsOf,
  type FrontendPageDraft,
  type FrontendSectionDraft,
} from "./frontend-shared";
import { lineAt, slugify, type ReaderContext, type ReaderFragment, type StoreReader } from "./sdk";

/**
 * Leitor de apresentação Vue/Nuxt (TypeScript determinístico).
 *
 * Não traduz Vue para React linha a linha: extrai a especificação da
 * experiência — páginas (rotas Nuxt `pages/` ou Vue Router), seções
 * (componentes usados + blocos semânticos inline), conteúdo, interações,
 * SEO, tokens, integrações e analytics — para a Store IR. O gerador
 * FastStore reconstrói a vitrine a partir dela; componente Vue não é
 * reaproveitável direto (candidateReuse não se aplica).
 *
 * Heurística textual estruturada sobre o SFC dissecado
 * (<template>/<script>/<style>), sem AST completo, sem executar código do
 * cliente e sem ler .env (o scanner já garante isso). Evidência
 * arquivo:linha e confiança por item; ambiguidade real vira pergunta.
 *
 * Limites honestos:
 * - SEO só de literais de string (useHead/useSeoMeta/definePageMeta/head);
 *   título vindo de variável/computed não é resolvido.
 * - Componente dinâmico (<component :is="variavel">) e render function sem
 *   <template> não geram markup de seção.
 * - Tokens de <style> no SFC são extraídos (variáveis CSS/SCSS,
 *   breakpoints, font-family), mas valores vindos de tema JS/TS fora de
 *   tailwind.config não são interpretados.
 */

// ---------------------------------------------------------------------------
// SFC: dissecação template/script/style
// ---------------------------------------------------------------------------

interface SfcBlock {
  content: string;
  /** Índice do conteúdo do bloco dentro do arquivo (evidência arquivo:linha). */
  index: number;
}

interface Sfc {
  template: SfcBlock | undefined;
  script: string;
  styles: SfcBlock[];
}

/** Bloco <tag>...</tag> com contagem de aninhamento (template dentro de template). */
function extractBlock(content: string, tag: string, from: number): { block: SfcBlock; end: number } | undefined {
  const openPattern = new RegExp(`<${tag}\\b[^>]*>`, "g");
  openPattern.lastIndex = from;
  const open = openPattern.exec(content);
  if (!open) return undefined;
  if (open[0].endsWith("/>")) {
    return { block: { content: "", index: open.index + open[0].length }, end: open.index + open[0].length };
  }
  const contentStart = open.index + open[0].length;
  const tagPattern = new RegExp(`</?${tag}\\b[^>]*>`, "g");
  tagPattern.lastIndex = contentStart;
  let depth = 1;
  for (const m of content.matchAll(tagPattern)) {
    const text = m[0];
    if (text.startsWith("</")) {
      depth -= 1;
      if (depth === 0) {
        return {
          block: { content: content.slice(contentStart, m.index), index: contentStart },
          end: m.index + text.length,
        };
      }
    } else if (!text.endsWith("/>")) {
      depth += 1;
    }
  }
  // Bloco sem fechamento: usa o restante do arquivo, sem inventar estrutura.
  return { block: { content: content.slice(contentStart), index: contentStart }, end: content.length };
}

function parseSfc(file: ScannedFile): Sfc {
  const template = extractBlock(file.content, "template", 0)?.block;
  const scripts: string[] = [];
  let cursor = 0;
  for (;;) {
    const found = extractBlock(file.content, "script", cursor);
    if (!found) break;
    scripts.push(found.block.content);
    cursor = found.end;
  }
  const styles: SfcBlock[] = [];
  cursor = 0;
  for (;;) {
    const found = extractBlock(file.content, "style", cursor);
    if (!found) break;
    styles.push(found.block);
    cursor = found.end;
  }
  return { template, script: scripts.join("\n"), styles };
}

// ---------------------------------------------------------------------------
// Caminhos e nomes de componente
// ---------------------------------------------------------------------------

function segments(path: string): string[] {
  return path.replace(/\\/g, "/").split("/").filter(Boolean);
}

function basename(path: string): string {
  const parts = segments(path);
  return parts[parts.length - 1] ?? path;
}

/** Trecho do caminho depois do primeiro segmento `dir` (pages/components/...). */
function afterSegment(path: string, dir: string): string[] | undefined {
  const parts = segments(path);
  const at = parts.indexOf(dir);
  if (at < 0 || at === parts.length - 1) return undefined;
  return parts.slice(at + 1);
}

function pascalCase(value: string): string {
  return value
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

interface ComponentDef {
  /** Nome PascalCase registrado (auto-import Nuxt ou nome do arquivo). */
  name: string;
  file: ScannedFile;
  sfc: Sfc;
}

interface VueProject {
  files: ScannedFile[];
  vueFiles: ScannedFile[];
  sfcByPath: Map<string, Sfc>;
  /** Auto-import Nuxt: components/ (recursivo) .vue por nome PascalCase e kebab. */
  autoImport: Map<string, ComponentDef>;
  layouts: Map<string, ScannedFile>;
  shell: ScannedFile | undefined;
  isNuxt: boolean;
}

function buildProject(files: ScannedFile[]): VueProject {
  const vueFiles = files.filter((f) => f.path.toLowerCase().endsWith(".vue"));
  const sfcByPath = new Map<string, Sfc>();
  for (const file of vueFiles) sfcByPath.set(file.path, parseSfc(file));

  const autoImport = new Map<string, ComponentDef>();
  for (const file of vueFiles) {
    const rel = afterSegment(file.path, "components");
    if (!rel) continue;
    const sfc = sfcByPath.get(file.path);
    if (!sfc) continue;
    const base = pascalCase(basename(file.path).replace(/\.vue$/i, ""));
    // Nuxt prefixa pela pasta: components/base/Botao.vue => <BaseBotao/>.
    const prefixed = pascalCase(rel.join("-").replace(/\.vue$/i, ""));
    for (const name of [prefixed, base]) {
      if (name && !autoImport.has(name)) autoImport.set(name, { name, file, sfc });
    }
  }

  const layouts = new Map<string, ScannedFile>();
  for (const file of vueFiles) {
    const rel = afterSegment(file.path, "layouts");
    if (!rel || rel.length !== 1) continue;
    layouts.set(basename(file.path).replace(/\.vue$/i, "").toLowerCase(), file);
  }

  const shell = vueFiles.find((f) => {
    const parts = segments(f.path);
    return (
      basename(f.path).toLowerCase() === "app.vue" &&
      !parts.includes("pages") &&
      !parts.includes("components") &&
      !parts.includes("layouts")
    );
  });

  const deps = packageDeps(files);
  const isNuxt =
    deps.has("nuxt") ||
    files.some((f) => /(^|\/)nuxt\.config\.(ts|js|mjs)$/.test(f.path)) ||
    layouts.size > 0;

  const project: VueProject = { files, vueFiles, sfcByPath, autoImport, layouts, shell, isNuxt };
  return project;
}

/** Resolve um specifier de import para um arquivo escaneado, sem executar nada. */
function resolveImport(spec: string, fromFile: ScannedFile, files: ScannedFile[]): ScannedFile | undefined {
  const clean = spec.split(/[?#]/)[0] ?? spec;
  let target: string;
  if (clean.startsWith(".")) {
    const dir = segments(fromFile.path).slice(0, -1);
    for (const part of clean.split("/")) {
      if (part === "..") dir.pop();
      else if (part !== "." && part !== "") dir.push(part);
    }
    target = dir.join("/");
  } else {
    // Aliases Nuxt/Vite: ~/ @/ ~~ @@/ apontam para a raiz (ou src/ app/).
    target = clean.replace(/^~~?\//, "").replace(/^@@?\//, "").replace(/^\//, "");
  }
  const candidates = [target, `${target}.vue`, `${target}/index.vue`, `src/${target}`, `app/${target}`];
  for (const candidate of candidates) {
    const exact = files.find((f) => f.path === candidate);
    if (exact) return exact;
  }
  // Último recurso: sufixo de caminho único/mais curto (alias com raiz distinta).
  const suffixMatches = files
    .filter((f) => candidates.some((c) => f.path.endsWith(`/${c}`)))
    .sort((a, b) => a.path.length - b.path.length);
  return suffixMatches[0];
}

/** Imports de .vue num script: nome local -> arquivo resolvido. */
function vueImports(script: string, fromFile: ScannedFile, project: VueProject): Map<string, ComponentDef> {
  const imports = new Map<string, ComponentDef>();
  const register = (localName: string, spec: string): void => {
    const file = resolveImport(spec, fromFile, project.files);
    if (!file || !file.path.toLowerCase().endsWith(".vue")) return;
    const sfc = project.sfcByPath.get(file.path) ?? parseSfc(file);
    imports.set(pascalCase(localName), { name: pascalCase(localName), file, sfc });
  };
  for (const m of script.matchAll(
    /import\s+([A-Za-z_$][\w$]*)\s*(?:,\s*\{[^}]*\})?\s+from\s*["']([^"']+)["']/g,
  )) {
    if (m[1] && m[2]) register(m[1], m[2]);
  }
  for (const m of script.matchAll(/import\s*\{[^}]*\bdefault\s+as\s+([A-Za-z_$][\w$]*)[^}]*\}\s*from\s*["']([^"']+)["']/g)) {
    if (m[1] && m[2]) register(m[1], m[2]);
  }
  for (const m of script.matchAll(
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:defineAsyncComponent\s*\(\s*(?:\(\s*\)\s*=>\s*)?)?import\s*\(\s*["']([^"']+)["']\s*\)/g,
  )) {
    if (m[1] && m[2]) register(m[1], m[2]);
  }
  return imports;
}

// ---------------------------------------------------------------------------
// Seções de um template: componentes usados + blocos semânticos inline
// ---------------------------------------------------------------------------

interface OrderedDraft {
  sortKey: number;
  seq: number;
  draft: FrontendSectionDraft;
}

const BUILTIN_TAGS = new Set([
  "NuxtLink",
  "NuxtPage",
  "NuxtLayout",
  "NuxtImg",
  "NuxtPicture",
  "ClientOnly",
  "Teleport",
  "Transition",
  "TransitionGroup",
  "KeepAlive",
  "Suspense",
  "RouterLink",
  "RouterView",
  "Component",
  "Slot",
]);

interface ComponentUsage {
  pascal: string;
  index: number;
}

function componentUsages(template: string): ComponentUsage[] {
  const usages: ComponentUsage[] = [];
  for (const m of template.matchAll(/<([A-Z][A-Za-z0-9]*|[a-z][a-z0-9]*(?:-[a-z0-9]+)+)\b/g)) {
    if (!m[1]) continue;
    const pascal = pascalCase(m[1]);
    if (BUILTIN_TAGS.has(pascal)) continue;
    usages.push({ pascal, index: m.index ?? 0 });
  }
  // <component :is="ProductCard"> com nome literal resolvível.
  for (const m of template.matchAll(/<component\b[^>]*\b:?is=["']([A-Za-z][\w-]*)["']/g)) {
    if (m[1]) usages.push({ pascal: pascalCase(m[1]), index: m.index ?? 0 });
  }
  return usages.sort((a, b) => a.index - b.index);
}

/**
 * Seções de um trecho de template. Componente resolvido (auto-import ou
 * import) vira seção kind "component" com o template dele; componente
 * aninhado dentro de outro também entra (ex.: newsletter no rodapé), uma
 * vez por página (visited), sem duplicar com o bloco semântico que só o
 * envolve. Bloco semântico inline entra via semanticSectionDrafts.
 */
function sectionDraftsForTemplate(args: {
  template: string;
  templateOffset: number;
  file: ScannedFile;
  imports: Map<string, ComponentDef>;
  project: VueProject;
  visited: Set<string>;
  includeSemantic: boolean;
}): FrontendSectionDraft[] {
  const { template, templateOffset, file, imports, project, visited } = args;
  const ordered: OrderedDraft[] = [];
  let seq = 0;

  const addComponent = (def: ComponentDef, usageIndex: number, depth: number): void => {
    if (visited.has(def.file.path)) return;
    visited.add(def.file.path);
    const compTemplate = def.sfc.template;
    ordered.push({
      sortKey: usageIndex,
      seq: seq++,
      draft: {
        name: componentSectionName(def.name),
        kind: "component",
        file: def.file.path,
        index: compTemplate?.index ?? 0,
        html: compTemplate?.content ?? "",
        includes: [def.name],
        sourceContent: def.file.content,
      },
    });
    if (depth >= 3 || !compTemplate) return;
    const nestedImports = vueImports(def.sfc.script, def.file, project);
    for (const usage of componentUsages(compTemplate.content)) {
      const nested = nestedImports.get(usage.pascal) ?? project.autoImport.get(usage.pascal);
      if (nested) addComponent(nested, usageIndex, depth + 1);
    }
  };

  const resolvedUsages: ComponentUsage[] = [];
  for (const usage of componentUsages(template)) {
    const def = imports.get(usage.pascal) ?? project.autoImport.get(usage.pascal);
    if (!def) continue;
    resolvedUsages.push(usage);
    addComponent(def, usage.index, 0);
  }

  if (args.includeSemantic) {
    for (const draft of semanticSectionDrafts(template, file.path)) {
      // Container do slot/página do layout não é seção da vitrine.
      if (/<(slot|NuxtPage|NuxtLayout|RouterView|router-view)\b/.test(draft.html)) continue;
      // Bloco que só envolve componente(s) já extraído(s), sem texto próprio,
      // duplicaria a seção do componente.
      const wrapsComponent = resolvedUsages.some(
        (u) => u.index >= draft.index && u.index < draft.index + draft.html.length,
      );
      const ownText = stripMarkup(draft.html);
      const hasOwnContent =
        headingsOf(draft.html, "h2").length > 0 ||
        textsOf(draft.html).length > 0 ||
        /<(form|input|select|textarea|button|a)\b/i.test(draft.html) ||
        ownText.length >= 40;
      if (wrapsComponent && !hasOwnContent) continue;
      ordered.push({
        sortKey: draft.index,
        seq: seq++,
        draft: {
          ...draft,
          index: templateOffset + draft.index,
          sourceContent: file.content,
        },
      });
    }
  }

  return ordered
    .sort((a, b) => a.sortKey - b.sortKey || a.seq - b.seq)
    .map((entry) => entry.draft);
}

/** Fatias de template antes/depois do slot (layout) ou da página (casca app.vue). */
function splitAroundSlot(template: string): { pre: string; post: string; postOffset: number } {
  const slot = /<(slot|NuxtPage|NuxtLayout|RouterView|router-view)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/.exec(template);
  if (!slot) return { pre: template, post: "", postOffset: template.length };
  const postOffset = (slot.index ?? 0) + slot[0].length;
  return { pre: template.slice(0, slot.index ?? 0), post: template.slice(postOffset), postOffset };
}

/** Seções herdadas de layout/casca: o que vem antes e depois do slot. */
function inheritedSections(
  wrapper: ScannedFile,
  project: VueProject,
  visited: Set<string>,
): { pre: FrontendSectionDraft[]; post: FrontendSectionDraft[] } {
  const sfc = project.sfcByPath.get(wrapper.path);
  if (!sfc?.template) return { pre: [], post: [] };
  const imports = vueImports(sfc.script, wrapper, project);
  const { pre, post, postOffset } = splitAroundSlot(sfc.template.content);
  return {
    pre: sectionDraftsForTemplate({
      template: pre,
      templateOffset: sfc.template.index,
      file: wrapper,
      imports,
      project,
      visited,
      includeSemantic: true,
    }),
    post: sectionDraftsForTemplate({
      template: post,
      templateOffset: sfc.template.index + postOffset,
      file: wrapper,
      imports,
      project,
      visited,
      includeSemantic: true,
    }),
  };
}

// ---------------------------------------------------------------------------
// SEO e layout declarados no script
// ---------------------------------------------------------------------------

function literalAfter(script: string, pattern: RegExp): string | undefined {
  const m = pattern.exec(script);
  return m?.[1]?.trim() || undefined;
}

function seoOf(script: string): { title?: string; metaDescription?: string } {
  const title =
    literalAfter(script, /\buseHead\s*\(\s*\{[\s\S]{0,600}?\btitle\s*:\s*["'`]([^"'`]+)["'`]/) ??
    literalAfter(script, /\buseSeoMeta\s*\(\s*\{[\s\S]{0,600}?\btitle\s*:\s*["'`]([^"'`]+)["'`]/) ??
    literalAfter(script, /\bdefinePageMeta\s*\(\s*\{[\s\S]{0,400}?\btitle\s*:\s*["'`]([^"'`]+)["'`]/) ??
    // Nuxt 2: head() { return { title: "...", meta: [...] } } ou head: { ... }
    literalAfter(script, /\bhead\s*(?:\(\s*\)\s*\{|:\s*\{)[\s\S]{0,800}?\btitle\s*:\s*["'`]([^"'`]+)["'`]/);
  const metaDescription =
    literalAfter(
      script,
      /\bname\s*:\s*["']description["']\s*,\s*content\s*:\s*["'`]([^"'`]+)["'`]/,
    ) ??
    literalAfter(
      script,
      /\bcontent\s*:\s*["'`]([^"'`]+)["'`]\s*,\s*name\s*:\s*["']description["']/,
    ) ??
    literalAfter(script, /\buseSeoMeta\s*\(\s*\{[\s\S]{0,600}?\bdescription\s*:\s*["'`]([^"'`]+)["'`]/);
  const seo: { title?: string; metaDescription?: string } = {};
  if (title) seo.title = title;
  if (metaDescription) seo.metaDescription = metaDescription;
  return seo;
}

/** Layout declarado: definePageMeta({layout}) ou Nuxt 2 `layout: "x"`. */
function declaredLayout(script: string): string | false | undefined {
  const meta = /\bdefinePageMeta\s*\(\s*\{([\s\S]{0,600}?)\}\s*\)/.exec(script)?.[1];
  const scope = meta ?? script;
  if (/\blayout\s*:\s*false\b/.test(scope)) return false;
  const named =
    /\blayout\s*:\s*["']([^"']+)["']/.exec(scope)?.[1] ??
    /\blayout\s*:\s*\{\s*name\s*:\s*["']([^"']+)["']/.exec(scope)?.[1];
  return named?.toLowerCase();
}

// ---------------------------------------------------------------------------
// Montagem de uma página a partir de um SFC
// ---------------------------------------------------------------------------

function pageTypeOf(url: string, view: string): PageType {
  const parts = segments(url);
  const last = parts[parts.length - 1] ?? "";
  const beforeLast = parts[parts.length - 2] ?? "";
  // categorias/[slug] é listagem da categoria (PLP), não PDP.
  if (/^\[.*\]$/.test(last) && /^(categorias?|categories|colecoes|collections)$/.test(beforeLast)) {
    return "plp";
  }
  // Catch-all solto ([...slug]) costuma ser conteúdo/404: ambíguo de propósito.
  if (/^\[\.\.\./.test(last) && !/(produtos?|products?)/.test(url)) return "other";
  return pageTypeFromUrlOrName(url || view);
}

interface PageSource {
  file: ScannedFile;
  view: string;
  url: string;
  origin: "nuxt-pages" | "vue-router" | "views";
  evidenceDetail: string;
  routeTitle?: string;
}

function buildPageDraft(source: PageSource, project: VueProject): FrontendPageDraft {
  const sfc = project.sfcByPath.get(source.file.path) ?? parseSfc(source.file);
  const template = sfc.template?.content ?? "";
  const type = pageTypeOf(source.url, source.view);
  const imports = vueImports(sfc.script, source.file, project);
  const visited = new Set<string>();

  // Casca (app.vue) e layout envolvem a página; checkout/admin não herdam
  // header/footer (VTEX tem os nativos).
  const inherit = type !== "checkout" && type !== "admin";
  const layoutName = declaredLayout(sfc.script);
  const layoutFile =
    layoutName === false
      ? undefined
      : layoutName
        ? project.layouts.get(layoutName)
        : project.layouts.get("default");

  let shellPre: FrontendSectionDraft[] = [];
  let shellPost: FrontendSectionDraft[] = [];
  let layoutPre: FrontendSectionDraft[] = [];
  let layoutPost: FrontendSectionDraft[] = [];
  if (inherit && project.shell && project.shell.path !== source.file.path) {
    const shell = inheritedSections(project.shell, project, visited);
    shellPre = shell.pre;
    shellPost = shell.post;
  }
  if (inherit && layoutFile) {
    const layout = inheritedSections(layoutFile, project, visited);
    layoutPre = layout.pre;
    layoutPost = layout.post;
  }
  const own = sectionDraftsForTemplate({
    template,
    templateOffset: sfc.template?.index ?? 0,
    file: source.file,
    imports,
    project,
    visited,
    includeSemantic: true,
  });

  const sections = [...shellPre, ...layoutPre, ...own, ...layoutPost, ...shellPost];
  const seo = seoOf(sfc.script);
  const h1 =
    headingsOf(template, "h1")[0] ??
    sections.map((s) => headingsOf(s.html, "h1")[0]).find(Boolean);

  const draft: FrontendPageDraft = {
    view: source.view,
    url: source.url,
    type,
    file: source.file.path,
    content: template,
    evidenceDetail: source.evidenceDetail,
    sections,
    confidence:
      type === "other"
        ? 0.55
        : source.origin === "nuxt-pages"
          ? 0.9
          : source.origin === "vue-router"
            ? 0.85
            : 0.6,
  };
  const title = seo.title ?? source.routeTitle;
  if (title) draft.title = title;
  if (seo.metaDescription) draft.metaDescription = seo.metaDescription;
  if (h1) draft.h1 = h1;
  if (layoutFile && layoutName !== false) {
    draft.layout = layoutName ?? "default";
  }
  const events = analyticsEventsOf(source.file.content);
  if (events.length > 0) draft.analyticsEvents = events;
  return draft;
}

// ---------------------------------------------------------------------------
// Rotas Nuxt: pages/ (recursivo) .vue
// ---------------------------------------------------------------------------

function nuxtPageSources(project: VueProject): PageSource[] {
  const sources: PageSource[] = [];
  for (const file of project.vueFiles) {
    const rel = afterSegment(file.path, "pages");
    if (!rel) continue;
    const view = rel.join("/").replace(/\.vue$/i, "");
    const urlParts = [...rel];
    urlParts[urlParts.length - 1] = basename(file.path).replace(/\.vue$/i, "");
    if (urlParts[urlParts.length - 1] === "index") urlParts.pop();
    // [[slug]] (opcional) vira [slug] na URL padrão da IR.
    const url = `/${urlParts.map((p) => p.replace(/^\[\[(.+)\]\]$/, "[$1]")).join("/")}`.replace(/\/$/, "") || "/";
    sources.push({
      file,
      view,
      url,
      origin: "nuxt-pages",
      evidenceDetail: `Página Nuxt pages/${view}.vue (rota ${url})`,
    });
  }
  return sources.sort((a, b) => a.url.localeCompare(b.url) || a.view.localeCompare(b.view));
}

// ---------------------------------------------------------------------------
// Vue Router: router/index.ts, routes.ts, createRouter(...)
// ---------------------------------------------------------------------------

/** Índice logo depois do fim da string que abre em `start` (aspas simples/duplas/crase). */
function skipString(content: string, start: number): number {
  const quote = content[start] ?? "";
  let i = start + 1;
  while (i < content.length && content[i] !== quote) {
    if (content[i] === "\\") i += 1;
    i += 1;
  }
  return i + 1;
}

/** Índice do delimitador que fecha o aberto em `start`, pulando strings/comentários. */
function matchingDelimiter(content: string, start: number, open: string, close: string): number {
  let depth = 0;
  let i = start;
  while (i < content.length) {
    const ch = content[i] ?? "";
    const next = content[i + 1] ?? "";
    if (ch === "/" && next === "/") {
      const eol = content.indexOf("\n", i);
      i = eol < 0 ? content.length : eol;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = content.indexOf("*/", i + 2);
      i = end < 0 ? content.length : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      i += 1;
      while (i < content.length && content[i] !== ch) {
        if (content[i] === "\\") i += 1;
        i += 1;
      }
      i += 1;
      continue;
    }
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return content.length - 1;
}

interface RouteObject {
  start: number;
  end: number;
  path: string;
  name?: string;
  componentSpec?: string;
  componentName?: string;
  redirect: boolean;
  metaTitle?: string;
  childrenRange?: { start: number; end: number };
  parent?: RouteObject;
}

/** Campos diretos (profundidade 0) de um objeto literal: chave -> texto do valor. */
function directFields(content: string, start: number, end: number): Map<string, { value: string; valueStart: number }> {
  const fields = new Map<string, { value: string; valueStart: number }>();
  let i = start + 1;
  let depth = 0;
  while (i < end) {
    const ch = content[i] ?? "";
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(content, i);
      continue;
    }
    if (ch === "{" || ch === "[" || ch === "(") depth += 1;
    else if (ch === "}" || ch === "]" || ch === ")") depth -= 1;
    else if (depth === 0 && /[A-Za-z_$]/.test(ch)) {
      const keyMatch = /^([A-Za-z_$][\w$]*)\s*:/.exec(content.slice(i, end));
      if (keyMatch?.[1]) {
        const valueStart = i + keyMatch[0].length;
        // Valor vai até a vírgula de profundidade 0 ou o fim do objeto.
        let j = valueStart;
        let valueDepth = 0;
        while (j < end) {
          const c = content[j] ?? "";
          if (c === '"' || c === "'" || c === "`") {
            j = skipString(content, j);
            continue;
          }
          if (c === "{" || c === "[" || c === "(") valueDepth += 1;
          else if (c === "}" || c === "]" || c === ")") {
            if (valueDepth === 0) break;
            valueDepth -= 1;
          } else if (c === "," && valueDepth === 0) break;
          j += 1;
        }
        fields.set(keyMatch[1], { value: content.slice(valueStart, j).trim(), valueStart });
        i = j;
        continue;
      }
    }
    i += 1;
  }
  return fields;
}

function stringLiteral(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return /^["'`]([^"'`]+)["'`]$/.exec(value.trim())?.[1];
}

function routeObjectsOf(file: ScannedFile): RouteObject[] {
  const content = file.content;
  const routes: RouteObject[] = [];
  let i = 0;
  while (i < content.length) {
    const ch = content[i] ?? "";
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(content, i);
      continue;
    }
    if (ch === "{") {
      const end = matchingDelimiter(content, i, "{", "}");
      const fields = directFields(content, i, end);
      const path = stringLiteral(fields.get("path")?.value);
      if (path !== undefined) {
        const componentValue = fields.get("component")?.value ?? "";
        const route: RouteObject = {
          start: i,
          end,
          path,
          redirect: fields.has("redirect"),
        };
        const name = stringLiteral(fields.get("name")?.value);
        if (name) route.name = name;
        const lazySpec = /import\s*\(\s*["']([^"']+)["']\s*\)/.exec(componentValue)?.[1];
        if (lazySpec) route.componentSpec = lazySpec;
        else if (/^[A-Za-z_$][\w$]*$/.test(componentValue)) route.componentName = componentValue;
        const metaTitle = /\btitle\s*:\s*["'`]([^"'`]+)["'`]/.exec(fields.get("meta")?.value ?? "")?.[1];
        if (metaTitle) route.metaTitle = metaTitle;
        const children = fields.get("children");
        if (children) {
          route.childrenRange = { start: children.valueStart, end: children.valueStart + children.value.length };
        }
        routes.push(route);
      }
    }
    i += 1;
  }
  // Pai = menor objeto de rota cujo `children` contém este objeto.
  for (const route of routes) {
    const parents = routes
      .filter(
        (other) =>
          other !== route &&
          other.childrenRange !== undefined &&
          route.start >= other.childrenRange.start &&
          route.start <= other.childrenRange.end,
      )
      .sort((a, b) => a.end - a.start - (b.end - b.start));
    if (parents[0]) route.parent = parents[0];
  }
  return routes;
}

function fullRoutePath(route: RouteObject): string {
  if (route.path.startsWith("/") || !route.parent) {
    return route.path.startsWith("/") ? route.path : `/${route.path}`;
  }
  if (route.path === "") return fullRoutePath(route.parent);
  return `${fullRoutePath(route.parent).replace(/\/$/, "")}/${route.path}`;
}

/** /produtos/:slug -> /produtos/[slug]; /:pathMatch(.*)* -> /[...pathMatch]. */
function routerUrlToIr(path: string): string {
  const converted = path
    .split("/")
    .map((part) => {
      const catchAll = /^:([A-Za-z0-9_]+)\(\.\*\)\*?$/.exec(part);
      if (catchAll?.[1]) return `[...${catchAll[1]}]`;
      const param = /^:([A-Za-z0-9_]+)(?:\([^)]*\))?\??$/.exec(part);
      if (param?.[1]) return `[${param[1]}]`;
      return part;
    })
    .join("/");
  return converted === "" ? "/" : converted;
}

function isRouterFile(file: ScannedFile): boolean {
  if (!/\.(ts|js|mjs)$/.test(file.path)) return false;
  const parts = segments(file.path);
  const base = basename(file.path).replace(/\.(ts|js|mjs)$/, "");
  return (
    parts.includes("router") ||
    base === "router" ||
    base === "routes" ||
    /\bcreateRouter\s*\(/.test(file.content)
  );
}

function routerPageSources(
  project: VueProject,
  questions: HumanQuestion[],
): PageSource[] {
  const sources: PageSource[] = [];
  for (const file of project.files.filter(isRouterFile)) {
    const imports = vueImports(file.content, file, project);
    for (const route of routeObjectsOf(file)) {
      if (route.redirect && !route.componentSpec && !route.componentName) continue;
      const url = routerUrlToIr(fullRoutePath(route));
      let componentFile: ScannedFile | undefined;
      if (route.componentSpec) {
        componentFile = resolveImport(route.componentSpec, file, project.files);
      } else if (route.componentName) {
        componentFile =
          imports.get(pascalCase(route.componentName))?.file ??
          project.autoImport.get(pascalCase(route.componentName))?.file ??
          project.vueFiles.find(
            (f) => pascalCase(basename(f.path).replace(/\.vue$/i, "")) === pascalCase(route.componentName ?? ""),
          );
      }
      if (!componentFile || !componentFile.path.toLowerCase().endsWith(".vue")) {
        questions.push({
          id: `q:vue-router:${slugify(url) || "raiz"}`,
          topic: `vue-router:${url}`,
          question: `A rota ${url} do Vue Router aponta para um componente que não foi resolvido nos arquivos escaneados. Qual tela é essa na loja nova?`,
          reason: "Componente da rota não resolvido por import nem por nome de arquivo .vue.",
          confidence: 0.5,
          evidence: [
            {
              file: file.path,
              line: lineAt(file.content, route.start),
              detail: `Rota Vue Router ${url} sem componente resolvido`,
            },
          ],
        });
        continue;
      }
      const source: PageSource = {
        file: componentFile,
        view: url === "/" ? "index" : url.replace(/^\//, ""),
        url,
        origin: "vue-router",
        evidenceDetail: `Rota Vue Router ${url} -> ${componentFile.path} (${file.path}:${lineAt(file.content, route.start)})`,
      };
      if (route.metaTitle) source.routeTitle = route.metaTitle;
      sources.push(source);
    }
  }
  return sources;
}

/** Fallback: views/ (recursivo) .vue quando não há pages/ nem Vue Router resolvido. */
function viewsPageSources(project: VueProject): PageSource[] {
  const sources: PageSource[] = [];
  for (const file of project.vueFiles) {
    const rel = afterSegment(file.path, "views");
    if (!rel) continue;
    const view = rel.join("/").replace(/\.vue$/i, "");
    const base = basename(file.path).replace(/\.vue$/i, "");
    const url = /^(home|index)$/i.test(base) && rel.length === 1 ? "/" : `/${slugify(base)}`;
    sources.push({
      file,
      view,
      url,
      origin: "views",
      evidenceDetail: `View Vue views/${view}.vue sem rota declarada detectada (URL inferida do nome)`,
    });
  }
  return sources;
}

// ---------------------------------------------------------------------------
// Tokens: CSS/SCSS/Tailwind + variáveis dentro de <style> do SFC
// ---------------------------------------------------------------------------

function tokensWithSfcStyles(project: VueProject): DesignTokens {
  let tokens: DesignTokens;
  try {
    tokens = parseDesignTokens(project.files);
  } catch {
    // parseDesignTokens (frontend-shared) quebra com qualquer
    // tailwind.config: matchAll com regex sem flag global no bloco
    // borderRadius. Tokens não podem derrubar a leitura das páginas:
    // tenta de novo sem o config do Tailwind (cores/fontes do CSS e do
    // SFC continuam). Remover este desvio quando a base for corrigida.
    tokens = parseDesignTokens(
      project.files.filter((f) => !/tailwind\.config\.(js|ts|mjs|cjs)$/.test(f.path)),
    );
  }
  const put = (key: string, value: string, file: ScannedFile, index: number, detail: string): void => {
    if (/cor|color|primaria|primary|secundaria|secondary|fundo|background|texto|text/.test(key)) {
      if (!tokens.colors[key]) tokens.colors[key] = value;
    } else if (/fonte|font/.test(key)) {
      if (!tokens.fonts[key]) tokens.fonts[key] = value;
    } else if (/raio|radius|border/.test(key)) {
      if (!tokens.radii[key]) tokens.radii[key] = value;
    } else if (/espac|spacing|padding|margin|gap/.test(key)) {
      if (!tokens.spacing[key]) tokens.spacing[key] = value;
    }
    if (tokens.evidence.length < 20) {
      tokens.evidence.push({ file: file.path, line: lineAt(file.content, index), detail });
    }
  };
  for (const file of project.vueFiles) {
    const sfc = project.sfcByPath.get(file.path);
    if (!sfc) continue;
    for (const style of sfc.styles) {
      for (const m of style.content.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/g)) {
        if (!m[1] || !m[2]) continue;
        if (!tokens.cssVariables[m[1]]) tokens.cssVariables[m[1]] = m[2].trim();
        put(m[1].replace(/^--/, ""), m[2].trim(), file, style.index + (m.index ?? 0), `Variável CSS ${m[1]} em <style> do SFC`);
      }
      for (const m of style.content.matchAll(/\$([a-zA-Z0-9-]+)\s*:\s*([^;]+);/g)) {
        if (m[1] && m[2]) {
          put(m[1], m[2].trim(), file, style.index + (m.index ?? 0), `Variável SCSS $${m[1]} em <style> do SFC`);
        }
      }
      for (const m of style.content.matchAll(/@media[^{]*min-width:\s*([0-9]+)px/g)) {
        const bp = Number(m[1]);
        if (bp && !tokens.breakpoints.includes(bp)) tokens.breakpoints.push(bp);
      }
    }
  }
  tokens.breakpoints.sort((a, b) => a - b);
  return tokens;
}

// ---------------------------------------------------------------------------
// Leitor
// ---------------------------------------------------------------------------

/** Padrão de URL para comparar reivindicação: parâmetro vira []. */
function urlPattern(url: string): string {
  return url
    .replace(/\[\.\.\.[^\]]+\]/g, "[...]")
    .replace(/\[[^\]]+\]/g, "[]")
    .replace(/\/$/, "") || "/";
}

export const vueReader: StoreReader = {
  id: "vue-nuxt-ts",
  name: "Leitor de apresentação Vue/Nuxt (TypeScript determinístico)",
  capabilities: [
    {
      dimension: "frontend",
      technology: "vue-nuxt",
      extracts: [
        "páginas (rotas Nuxt pages/ e Vue Router)",
        "seções/componentes classificados",
        "conteúdo",
        "formulários/interações",
        "SEO (useHead/useSeoMeta/definePageMeta/head, h1)",
        "integrações e eventos de analytics",
      ],
      depth: "heuristica-textual",
    },
    {
      dimension: "frontend",
      technology: "css-tailwind",
      extracts: ["tokens de cor/fonte/raio/espaçamento", "breakpoints"],
      depth: "heuristica-textual",
    },
  ],
  supports(context: ReaderContext): boolean {
    // Sinal obrigatório é arquivo .vue: dependência vue/nuxt no package.json
    // sem nenhum .vue (ex.: fixture Laravel com Vite) não ativa o leitor.
    return context.files.some((f) => f.path.toLowerCase().endsWith(".vue"));
  },
  read(context: ReaderContext): ReaderFragment {
    const project = buildProject(context.files);
    const questions: HumanQuestion[] = [];

    const nuxtSources = nuxtPageSources(project);
    const routerSources = routerPageSources(project, questions);

    // pages/ cobrindo a URL dispensa a rota do Vue Router (sem pergunta:
    // é a mesma página declarada nos dois lugares).
    const nuxtPatterns = new Set(nuxtSources.map((s) => urlPattern(s.url)));
    const uncoveredRouter = routerSources.filter((s) => !nuxtPatterns.has(urlPattern(s.url)));

    let sources = [...nuxtSources, ...uncoveredRouter];
    if (sources.length === 0) sources = viewsPageSources(project);

    // Duas páginas reivindicando a mesma URL: mantém a primeira e pergunta.
    const claimed = new Map<string, PageSource>();
    const kept: PageSource[] = [];
    for (const source of sources) {
      const pattern = urlPattern(source.url);
      const first = claimed.get(pattern);
      if (!first) {
        claimed.set(pattern, source);
        kept.push(source);
        continue;
      }
      questions.push({
        id: `q:vue-url-duplicada:${slugify(pattern) || "raiz"}`,
        topic: `vue-url-duplicada:${source.url}`,
        question: `As páginas ${first.file.path} e ${source.file.path} reivindicam a mesma URL (${source.url}). Qual delas vale na loja nova?`,
        reason: "Duas origens declaram a mesma rota; o leitor manteve a primeira e não chutou a outra.",
        confidence: 0.5,
        evidence: [
          { file: first.file.path, line: 1, detail: `Página mantida para ${first.url}` },
          { file: source.file.path, line: 1, detail: `Página descartada para ${source.url}` },
        ],
      });
    }

    if (kept.length === 0 && project.vueFiles[0]) {
      questions.push({
        id: "q:vue-sem-paginas",
        topic: "vue-sem-paginas",
        question:
          "Há arquivos .vue, mas nenhuma página foi encontrada em pages/, no Vue Router ou em views/. Onde ficam as telas da loja?",
        reason: "Só componentes/layouts detectados; sem rota não há página para migrar.",
        confidence: 0.5,
        evidence: [
          {
            file: project.vueFiles[0].path,
            line: 1,
            detail: "Primeiro arquivo .vue escaneado, sem página resolvida",
          },
        ],
      });
    }

    const drafts = kept.map((source) => buildPageDraft(source, project));
    const finalized = finalizeFrontendPages(drafts, project.isNuxt ? "Vue/Nuxt" : "Vue");

    return {
      pages: finalized.pages,
      sections: finalized.sections,
      tokens: tokensWithSfcStyles(project),
      integrations: detectFrontendIntegrations(context.files),
      questions: [...finalized.questions, ...questions].sort((a, b) => a.id.localeCompare(b.id)),
    };
  },
};

/** Alias pelo nome da tecnologia, para quem integra o registro. */
export const vueNuxtReader = vueReader;
