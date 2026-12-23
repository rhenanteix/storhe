import type { ScannedFile } from "../scanner";
import type {
  ComponentClass,
  DesignTokens,
  HumanQuestion,
  IrIntegration,
  IrInteraction,
  IrPage,
  IrSection,
  PageType,
} from "../store-ir-v1";
import { lineAt, slugify } from "./sdk";

/**
 * Base compartilhada dos leitores de frontend (Blade, React/Next, Vue/Nuxt,
 * Angular). Todos devolvem a MESMA especificação de experiência para a
 * Store IR — páginas, seções classificadas, conteúdo, interações, tokens,
 * SEO, integrações e analytics — com evidência arquivo:linha e confiança.
 * Heurística textual determinística em TypeScript, sem AST completo e sem
 * executar código do cliente.
 */

export interface FrontendSectionDraft {
  /** Nome detectado (hero, product-card, newsletter, filtros…). */
  name: string;
  /** Origem do bloco: section, component, header, include… */
  kind: string;
  file: string;
  /** Índice do bloco dentro do conteúdo de `file` (para evidência). */
  index: number;
  /** Conteúdo do bloco/componente (markup) para extrair texto/interações. */
  html: string;
  includes: string[];
  /** Componente React reaproveitável no FastStore. */
  candidateReuse?: boolean;
  /** Conteúdo completo do arquivo de origem, para evidência arquivo:linha. */
  sourceContent?: string;
}

export interface FrontendPageDraft {
  view: string;
  url?: string;
  type?: PageType;
  file: string;
  /** Markup completo da página (para h1/textos quando não há seções). */
  content: string;
  title?: string;
  metaDescription?: string;
  h1?: string;
  layout?: string;
  confidence?: number;
  evidenceDetail: string;
  sections: FrontendSectionDraft[];
  analyticsEvents?: string[];
}

/** Dependências declaradas em qualquer package.json do projeto. */
export function packageDeps(files: ScannedFile[]): Set<string> {
  const deps = new Set<string>();
  for (const file of files) {
    if (!/(^|\/)package\.json$/.test(file.path)) continue;
    try {
      const parsed = JSON.parse(file.content) as Record<string, unknown>;
      for (const field of ["dependencies", "devDependencies", "peerDependencies"]) {
        const record = parsed[field];
        if (typeof record === "object" && record !== null) {
          for (const name of Object.keys(record)) deps.add(name);
        }
      }
    } catch {
      // package.json inválido: o leitor segue só pelos arquivos.
    }
  }
  return deps;
}

export function pageTypeFromUrlOrName(value: string): PageType {
  const v = value.toLowerCase().replace(/\\/g, "/");
  const clean = v.replace(/^\//, "").replace(/\/$/, "");
  if (clean === "" || clean === "home" || clean === "index" || clean.endsWith("/home")) return "home";
  if (/checkout|carrinho|(^|\/)cart(\/|$)/.test(clean)) return "checkout";
  if (/(^|\/)admin(\/|$)/.test(clean)) return "admin";
  if (/conta|account|login|cadastro|register/.test(clean)) return "account";
  if (/busca|search/.test(clean)) return "search";
  const hasParam = /\[.+\]|:.+|\{.+\}/.test(clean);
  if (/(produtos?|products?|categorias?|categories|colecoes|collections)/.test(clean)) {
    return hasParam ? "pdp" : "plp";
  }
  if (/sobre|about|institucional|blog|paginas?|pages?|conteudo|termos|privacidade|trocas|faq|ajuda/.test(clean)) {
    return "content";
  }
  if (hasParam) return "pdp";
  return "other";
}

export function componentSectionName(componentName: string): string {
  return slugify(componentName.replace(/([a-z0-9])([A-Z])/g, "$1-$2")) || slugify(componentName);
}

export function stripMarkup(markup: string): string {
  return markup
    .replace(/\{\{--[\s\S]*?--\}\}/g, " ")
    .replace(/\{\{[\s\S]*?\}\}/g, " ")
    .replace(/\{[^{}]*\}/g, " ")
    .replace(/@[a-zA-Z]+(\([^)]*\))?/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function headingsOf(content: string, tag: "h1" | "h2" | "h3"): string[] {
  const out: string[] = [];
  for (const m of content.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "gi"))) {
    const text = stripMarkup(m[1] ?? "");
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}

export function textsOf(content: string): string[] {
  const out: string[] = [];
  for (const m of content.matchAll(/<(p|blockquote|li)[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const text = stripMarkup(m[2] ?? "");
    if (text.length >= 12 && !out.includes(text)) out.push(text);
  }
  return out.slice(0, 12);
}

function fieldNamesOf(inner: string): string[] {
  const fields = new Set<string>();
  for (const m of inner.matchAll(/<(?:input|select|textarea)[^>]*>/gi)) {
    const tag = m[0];
    const name =
      /\bname=["']([^"']+)["']/.exec(tag)?.[1] ??
      /\bformControlName=["']([^"']+)["']/.exec(tag)?.[1] ??
      /\bv-model(?:\.[a-z]+)*=["']([^"']+)["']/.exec(tag)?.[1] ??
      /\bid=["']([^"']+)["']/.exec(tag)?.[1] ??
      /\bplaceholder=["']([^"']+)["']/.exec(tag)?.[1];
    if (name) fields.add(name);
  }
  for (const m of inner.matchAll(/\{\s*\.\.\.register\(["']([^"']+)["']\)/g)) {
    if (m[1]) fields.add(m[1]);
  }
  return [...fields];
}

function validationNote(inner: string): string {
  const notes: string[] = [];
  if (/\brequired\b/.test(inner)) notes.push("campos obrigatórios");
  if (/minLength|minlength/.test(inner)) notes.push("tamanho mínimo");
  if (/\bpattern\b/.test(inner)) notes.push("padrão/formato");
  if (/zod|yup|Validators\./.test(inner)) notes.push("validação declarativa");
  if (/type=["']email["']|Validators\.email/.test(inner)) notes.push("e-mail válido");
  return notes.length ? ` Validações: ${notes.join(", ")}.` : "";
}

function interactionKind(hay: string, method: string): { kind: IrInteraction["kind"]; description: string } {
  if (/newsletter|assinar|subscribe/.test(hay)) return { kind: "newsletter", description: "Assinatura de newsletter" };
  if (/checkout|finalizar|pagamento|payment/.test(hay)) {
    return { kind: "form", description: "Checkout / finalização de compra" };
  }
  if (/cep|frete|shipping|calcular.*prazo/.test(hay)) {
    return { kind: "shipping-calculator", description: "Cálculo de frete e prazo por CEP" };
  }
  if (/carrinho|cart|comprar|add-to-cart|addtocart|addcartitem|additem|adicionar/.test(hay)) {
    return { kind: "add-to-cart", description: "Adicionar ao carrinho / comprar" };
  }
  // searchParams (query string) não é busca: exige sinal de campo/ação.
  if (
    /busca|pesquisar|type="search"|placeholder="[^"]*search|name="(q|query|search)"/.test(hay) &&
    method === "GET"
  ) {
    return { kind: "search", description: "Busca de produtos" };
  }
  if (/categoria|ordenar|filtr|filter|sort/.test(hay)) {
    return { kind: "filter", description: "Filtros e ordenação da listagem" };
  }
  if (/variacao|variation|tamanho|size|cor\b|color/.test(hay)) {
    return { kind: "variation", description: "Seleção de variação do produto" };
  }
  return { kind: "form", description: "Formulário" };
}

/**
 * Interações de um bloco de markup: formulários (com campos e validações)
 * e sinais de handler (botão comprar, busca, filtro, CEP) fora de form.
 */
export function interactionsFromMarkup(
  html: string,
  file: string,
  fullContent: string,
  baseIndex: number,
  context = "",
): IrInteraction[] {
  const interactions: IrInteraction[] = [];
  const seen = new Set<string>();
  const push = (interaction: IrInteraction): void => {
    const key = `${interaction.kind}:${interaction.description}:${interaction.fields.join(",")}`;
    if (seen.has(key)) return;
    seen.add(key);
    interactions.push(interaction);
  };

  for (const form of html.matchAll(/<form([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const attrs = form[1] ?? "";
    const inner = form[2] ?? "";
    const action =
      /\baction=["']([^"']*)["']/.exec(attrs)?.[1] ??
      /\bonSubmit=\{([^}]*)\}/.exec(attrs)?.[1]?.trim() ??
      /@submit(?:\.[a-z]+)*=["']([^"']*)["']/.exec(attrs)?.[1] ??
      /\(ngSubmit\)=["']([^"']*)["']/.exec(attrs)?.[1];
    const method = (/\bmethod=["']([^"']*)["']/i.exec(attrs)?.[1] ?? "GET").toUpperCase();
    const fields = fieldNamesOf(inner);
    const hay = `${context} ${action ?? ""} ${attrs} ${fields.join(" ")} ${stripMarkup(inner)}`.toLowerCase();
    const { kind, description } = interactionKind(hay, method);
    const interaction: IrInteraction = {
      kind,
      description: description + validationNote(inner),
      method,
      fields,
      evidence: [
        {
          file,
          line: lineAt(fullContent, baseIndex + (form.index ?? 0)),
          detail: `Formulário ${method} ${action ?? "(handler)"} campos: ${fields.join(", ") || "—"}`,
        },
      ],
    };
    if (action && !action.includes("{")) interaction.action = action;
    push(interaction);
  }

  // Sinais fora de <form>: botão comprar, input de busca/CEP, select de filtro.
  const signals: Array<{ pattern: RegExp; kind: IrInteraction["kind"]; description: string; detail: string }> = [
    {
      pattern: /(onClick|@click|\(click\))[^>]{0,120}(comprar|addToCart|adicionarAoCarrinho|add-to-cart)|>\s*(Comprar|Add to cart|Adicionar ao carrinho)\s*</i,
      kind: "add-to-cart",
      description: "Adicionar ao carrinho / comprar",
      detail: "Botão/handler de compra detectado",
    },
    {
      pattern: /<input[^>]*(type=["']search["']|placeholder=["'][^"']*(busca|search|pesquisar)[^"']*["']|name=["'](q|busca|search)["'])/i,
      kind: "search",
      description: "Busca de produtos",
      detail: "Campo de busca detectado",
    },
    {
      pattern: /<input[^>]*(name|id|placeholder|formControlName)=["'][^"']*(cep|postal|zip)[^"']*["']/i,
      kind: "shipping-calculator",
      description: "Cálculo de frete e prazo por CEP",
      detail: "Campo de CEP detectado",
    },
    {
      pattern: /<select[^>]*(name|id|aria-label)=["'][^"']*(ordenar|sort|filtr|filter|categoria)[^"']*["']/i,
      kind: "filter",
      description: "Filtros e ordenação da listagem",
      detail: "Select de filtro/ordenação detectado",
    },
    {
      pattern: /<select[^>]*(name|id|aria-label)=["'][^"']*(tamanho|size|variacao|variation)[^"']*["']/i,
      kind: "variation",
      description: "Seleção de variação do produto",
      detail: "Select de variação detectado",
    },
  ];
  for (const signal of signals) {
    const m = signal.pattern.exec(html);
    if (!m) continue;
    if (interactions.some((i) => i.kind === signal.kind)) continue;
    push({
      kind: signal.kind,
      description: signal.description,
      fields: fieldNamesOf(html.slice(Math.max(0, (m.index ?? 0) - 200), (m.index ?? 0) + 300)),
      evidence: [
        {
          file,
          line: lineAt(fullContent, baseIndex + (m.index ?? 0)),
          detail: signal.detail,
        },
      ],
    });
  }
  return interactions;
}

/**
 * Blocos semânticos de um markup (section/aside/header/footer/nav/article),
 * aceitando class= (Vue/Angular/HTML) e className= (JSX). Seções aninhadas
 * entram em segunda passada, como no leitor Blade.
 */
export function semanticSectionDrafts(content: string, file: string): FrontendSectionDraft[] {
  const drafts: FrontendSectionDraft[] = [];
  const nameOf = (attrs: string, tag: string): string => {
    const cls = /\bclass(?:Name)?=["'`]([^"'`]+)["'`]/.exec(attrs)?.[1] ?? "";
    const idAttr = /\bid=["']([^"']+)["']/.exec(attrs)?.[1] ?? "";
    const firstClass = cls.split(/\s+/).filter(Boolean)[0] ?? "";
    return idAttr || firstClass || tag;
  };
  const blockPattern = /<(section|aside|article|header|footer|nav)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  for (const m of content.matchAll(blockPattern)) {
    const tag = (m[1] ?? "").toLowerCase();
    drafts.push({
      name: nameOf(m[2] ?? "", tag),
      kind: tag,
      file,
      index: m.index ?? 0,
      html: m[0],
      includes: [],
    });
  }
  for (const m of content.matchAll(/<section\b([^>]*)>([\s\S]*?)<\/section>/gi)) {
    const start = m.index ?? 0;
    if (drafts.some((d) => d.index === start)) continue;
    drafts.push({
      name: nameOf(m[1] ?? "", "section"),
      kind: "section",
      file,
      index: start,
      html: m[0],
      includes: [],
    });
  }
  return drafts.sort((a, b) => a.index - b.index);
}

export function classifyFrontendSection(
  name: string,
  pageType: PageType,
): { classification: ComponentClass; rationale: string; confidence: number } {
  const n = name.toLowerCase();
  if (pageType === "checkout" || pageType === "admin") {
    return {
      classification: "discard",
      rationale: "Tela de checkout/admin própria é descartada: VTEX tem checkout e painel nativos.",
      confidence: 0.95,
    };
  }
  if (/header|topo|cabecalho|menu|navbar|footer|rodape/.test(n)) {
    return {
      classification: "generated-section",
      rationale: "Cabeçalho/rodapé/menu viram componentes FastStore com os links e conteúdo migrados.",
      confidence: 0.85,
    };
  }
  if (/busca|search/.test(n)) {
    return {
      classification: "native",
      rationale: "Busca é nativa da VTEX (Intelligent Search); só configurar.",
      confidence: 0.9,
    };
  }
  if (/carrinho|cart|checkout|mini-cart|minicart/.test(n)) {
    return {
      classification: "native",
      rationale: "Carrinho/checkout são nativos da VTEX; não se traduz esse código.",
      confidence: 0.95,
    };
  }
  if (/filtro|filter|ordenar|sort|faceta/.test(n)) {
    return {
      classification: "native",
      rationale: "Filtros/ordenação da listagem são nativos do FastStore + Intelligent Search.",
      confidence: 0.85,
    };
  }
  if (/frete|shipping|cep|prazo/.test(n)) {
    return {
      classification: "custom-component",
      rationale: "Calculadora de frete na PDP precisa de componente FastStore ligado à logística VTEX.",
      confidence: 0.8,
    };
  }
  if (
    /hero|banner|destaque|shelf|vitrine|depoimento|testimonial|review|faq|newsletter|grade|grid|carousel|product-card|produto-card|card|produto-detalhe|product-detail|detalhe|galeria|gallery|preco|price|buy|comprar|relacionad|related|categoria|category|colecao|collection|promo|oferta|beneficio|vantagen|variant|variacao|breadcrumb|pagination|paginacao|wishlist|compare|prose|modal|drawer|dialog|accordion|toolbar|dropdown|quantity|description|descricao/.test(
      n,
    )
  ) {
    return {
      classification: "generated-section",
      rationale: "Seção de vitrine recriada como seção/componente FastStore com o conteúdo migrado.",
      confidence: 0.85,
    };
  }
  if (pageType === "content" || /institucional|sobre|about|conteudo|content|texto|historia/.test(n)) {
    return {
      classification: "content",
      rationale: "Conteúdo institucional vai para o Headless CMS da VTEX, editável pelo lojista.",
      confidence: 0.85,
    };
  }
  return {
    classification: "custom-component",
    rationale: "Seção sem correspondência óbvia: gerar componente FastStore e revisar com humano.",
    confidence: 0.5,
  };
}

/** Monta páginas/seções/perguntas da IR a partir dos drafts de um leitor. */
export function finalizeFrontendPages(
  drafts: FrontendPageDraft[],
  frameworkLabel: string,
): { pages: IrPage[]; sections: IrSection[]; questions: HumanQuestion[] } {
  const pages: IrPage[] = [];
  const sections: IrSection[] = [];
  const questions: HumanQuestion[] = [];
  const usedPageIds = new Map<string, number>();

  for (const draft of drafts) {
    const type = draft.type ?? pageTypeFromUrlOrName(draft.url ?? draft.view);
    const basePageId = `page:${slugify(draft.view) || slugify(draft.url ?? "pagina")}`;
    const pageCount = (usedPageIds.get(basePageId) ?? 0) + 1;
    usedPageIds.set(basePageId, pageCount);
    const pageId = pageCount > 1 ? `${basePageId}-${pageCount}` : basePageId;

    const sectionIds: string[] = [];
    const usedNames = new Map<string, number>();
    const addSection = (sectionDraft: FrontendSectionDraft): void => {
      const baseName = slugify(sectionDraft.name) || sectionDraft.kind;
      const count = (usedNames.get(baseName) ?? 0) + 1;
      usedNames.set(baseName, count);
      const sectionId = `section:${pageId.replace(/^page:/, "")}:${baseName}${count > 1 ? `-${count}` : ""}`;
      const { classification, rationale, confidence } = classifyFrontendSection(sectionDraft.name, type);
      const section: IrSection = {
        id: sectionId,
        pageId,
        name: sectionDraft.name,
        kind: sectionDraft.kind,
        classification,
        rationale,
        headings: [
          ...headingsOf(sectionDraft.html, "h1"),
          ...headingsOf(sectionDraft.html, "h2"),
          ...headingsOf(sectionDraft.html, "h3"),
        ],
        texts: textsOf(sectionDraft.html),
        includes: sectionDraft.includes,
        interactions: interactionsFromMarkup(
          sectionDraft.html,
          sectionDraft.file,
          sectionDraft.sourceContent ?? sectionDraft.html,
          sectionDraft.sourceContent ? sectionDraft.index : 0,
          sectionDraft.name,
        ),
        confidence,
        evidence: [
          {
            file: sectionDraft.file,
            line: sectionDraft.sourceContent
              ? lineAt(sectionDraft.sourceContent, sectionDraft.index)
              : 1,
            detail: `${sectionDraft.kind} "${sectionDraft.name}" (${frameworkLabel}) na página ${draft.view}`,
          },
        ],
      };
      if (sectionDraft.candidateReuse && classification !== "native" && classification !== "discard") {
        section.candidateReuse = true;
        section.reuseNote =
          "Componente React de origem: candidato a reaproveitamento/adaptação no FastStore (mesma tecnologia), revisando props, dados e estilos.";
      }
      sections.push(section);
      sectionIds.push(sectionId);
      if (confidence < 0.6) {
        questions.push({
          id: `q:${sectionId}`,
          topic: sectionId,
          question: `A seção "${sectionDraft.name}" da página ${draft.view} não tem correspondência óbvia no FastStore. Ela vira componente customizado, seção padrão ou sai da loja nova?`,
          reason: "Classificação de componente com confiança baixa por heurística textual.",
          confidence,
          evidence: section.evidence,
        });
      }
    };

    for (const sectionDraft of draft.sections) addSection(sectionDraft);

    if (sectionIds.length === 0) {
      addSection({
        name: "conteudo",
        kind: "page",
        file: draft.file,
        index: 0,
        html: draft.content,
        includes: [],
      });
      // Página sem bloco detectado não é ambiguidade: ajusta a confiança.
      const only = sections[sections.length - 1];
      if (only && only.confidence < 0.6 && type !== "other") {
        only.confidence = 0.7;
        const qi = questions.findIndex((q) => q.topic === only.id);
        if (qi >= 0) questions.splice(qi, 1);
      }
    }

    const pageClassification: ComponentClass =
      type === "checkout" || type === "admin"
        ? "discard"
        : type === "content"
          ? "content"
          : "generated-section";
    const confidence = draft.confidence ?? (type === "other" ? 0.55 : 0.85);
    const page: IrPage = {
      id: pageId,
      type,
      view: draft.view,
      sectionIds,
      classification: pageClassification,
      rationale:
        pageClassification === "discard"
          ? "Página de checkout/admin própria: descartar, VTEX já tem a dela."
          : pageClassification === "content"
            ? "Página institucional: conteúdo no Headless CMS + template FastStore."
            : "Página de vitrine recriada no FastStore a partir das seções extraídas.",
      confidence,
      evidence: [{ file: draft.file, line: 1, detail: draft.evidenceDetail }],
    };
    if (draft.url) page.url = draft.url;
    if (draft.layout) page.layout = draft.layout;
    if (draft.title) page.title = draft.title;
    if (draft.metaDescription) page.metaDescription = draft.metaDescription;
    const h1 = draft.h1 ?? headingsOf(draft.content, "h1")[0];
    if (h1) page.h1 = h1;
    if (draft.analyticsEvents && draft.analyticsEvents.length > 0) {
      page.analyticsEvents = [...new Set(draft.analyticsEvents)];
    }
    pages.push(page);
    if (confidence < 0.6) {
      questions.push({
        id: `q:${pageId}`,
        topic: pageId,
        question: `A página ${draft.view} não foi reconhecida como home/PLP/PDP/institucional. Qual é o papel dela na loja nova?`,
        reason: "Tipo de página não inferível pela rota/nome.",
        confidence,
        evidence: page.evidence,
      });
    }
  }

  const sectionQuestions = questions.filter((q) => q.id.startsWith("q:section:"));
  const otherQuestions = questions.filter((q) => !q.id.startsWith("q:section:"));
  if (sectionQuestions.length > 15) {
    otherQuestions.push({
      id: "q:sections-sem-correspondencia",
      topic: "sections:sem-correspondencia",
      question:
        `${sectionQuestions.length} seções/componentes não têm correspondência óbvia no FastStore ` +
        `(ex.: ${sectionQuestions.slice(0, 8).map((q) => q.topic.split(":").pop()).join(", ")}). ` +
        "Quais viram componente customizado, quais usam seção padrão e quais saem da loja nova?",
      reason: "Classificação de componente com confiança baixa em escala; revisão humana em lote.",
      confidence: 0.5,
      evidence: sectionQuestions.slice(0, 8).flatMap((q) => q.evidence),
    });
  } else {
    otherQuestions.push(...sectionQuestions);
  }

  return {
    pages: pages.sort((a, b) => a.id.localeCompare(b.id)),
    sections,
    questions: otherQuestions.sort((a, b) => a.id.localeCompare(b.id)),
  };
}

/** Tokens visuais de CSS/SCSS/Tailwind (mesma extração do leitor Blade). */
export function parseDesignTokens(files: ScannedFile[]): DesignTokens {
  const tokens: DesignTokens = {
    colors: {},
    fonts: {},
    radii: {},
    spacing: {},
    breakpoints: [],
    cssVariables: {},
    evidence: [],
  };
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
    tokens.evidence.push({ file: file.path, line: lineAt(file.content, index), detail });
  };

  for (const file of files) {
    if (/\.(css|scss)$/.test(file.path)) {
      for (const m of file.content.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/g)) {
        if (!m[1] || !m[2]) continue;
        tokens.cssVariables[m[1]] = m[2].trim();
        put(m[1].replace(/^--/, ""), m[2].trim(), file, m.index ?? 0, `Variável CSS ${m[1]}`);
      }
      // Variáveis SCSS: $cor-primaria: #14532d;
      for (const m of file.content.matchAll(/\$([a-zA-Z0-9-]+)\s*:\s*([^;]+);/g)) {
        if (!m[1] || !m[2]) continue;
        put(m[1], m[2].trim(), file, m.index ?? 0, `Variável SCSS $${m[1]}`);
      }
      for (const m of file.content.matchAll(/@media[^{]*min-width:\s*([0-9]+)px/g)) {
        const bp = Number(m[1]);
        if (bp && !tokens.breakpoints.includes(bp)) tokens.breakpoints.push(bp);
      }
      const fontFamily = /font-family:\s*([^;]+);/.exec(file.content);
      if (fontFamily?.[1] && !tokens.fonts["principal"]) {
        tokens.fonts["principal"] =
          fontFamily[1].replace(/var\([^)]*\)/g, "").replace(/\$[a-zA-Z0-9-]+/g, "").trim() ||
          fontFamily[1].trim();
      }
    }
    if (/\.(tsx|jsx|ts|js)$/.test(file.path)) {
      // Fonte declarada no layout: next/font/google (Inter) ou geist.
      const googleFont = /from\s+["']next\/font\/google["']/.exec(file.content);
      if (googleFont) {
        const imported = /import\s*\{([^}]+)\}\s*from\s*["']next\/font\/google["']/.exec(
          file.content,
        );
        const name = imported?.[1]?.split(",")[0]?.trim().split(/\s+as\s+/)[0];
        if (name && !tokens.fonts["principal"]) {
          tokens.fonts["principal"] = name.replace(/_/g, " ");
          tokens.evidence.push({
            file: file.path,
            line: lineAt(file.content, googleFont.index),
            detail: `Fonte next/font/google: ${name}`,
          });
        }
      }
      const geist = /from\s+["']geist\/font\/(sans|mono)["']/.exec(file.content);
      if (geist && !tokens.fonts["principal"]) {
        tokens.fonts["principal"] = geist[1] === "mono" ? "Geist Mono" : "Geist Sans";
        tokens.evidence.push({
          file: file.path,
          line: lineAt(file.content, geist.index),
          detail: "Fonte Geist (geist/font)",
        });
      }
    }
    if (/tailwind\.config\.(js|ts|mjs|cjs)$/.test(file.path)) {
      for (const m of file.content.matchAll(/([a-zA-Z0-9_-]+)\s*:\s*["'](#[0-9a-fA-F]{3,8})["']/g)) {
        if (m[1] && m[2]) put(m[1], m[2], file, m.index ?? 0, `Cor Tailwind ${m[1]}`);
      }
      const font = /fontFamily:\s*\{[^}]*?([a-zA-Z0-9_-]+)\s*:\s*\[([^\]]+)\]/s.exec(file.content);
      if (font?.[1] && font[2] && !tokens.fonts[font[1]]) {
        tokens.fonts[font[1]] = font[2].replace(/["']/g, "").trim();
      }
      for (const m of file.content.matchAll(/borderRadius:\s*\{([^}]*)\}/gs)) {
        for (const r of (m[1] ?? "").matchAll(/([a-zA-Z0-9_-]+)\s*:\s*["']([^"']+)["']/g)) {
          if (r[1] && r[2] && !tokens.radii[r[1]]) tokens.radii[r[1]] = r[2];
        }
      }
    }
  }
  tokens.breakpoints.sort((a, b) => a - b);
  tokens.evidence = tokens.evidence.slice(0, 20);
  return tokens;
}

/** Eventos de analytics detectados num conteúdo (gtag/fbq/dataLayer/track). */
export function analyticsEventsOf(content: string): string[] {
  const events = new Set<string>();
  for (const m of content.matchAll(/gtag\(\s*["']event["']\s*,\s*["']([^"']+)["']/g)) {
    if (m[1]) events.add(m[1]);
  }
  for (const m of content.matchAll(/fbq\(\s*["']track(?:Custom)?["']\s*,\s*["']([^"']+)["']/g)) {
    if (m[1]) events.add(m[1]);
  }
  for (const m of content.matchAll(/dataLayer\.push\(\s*\{[^}]*event\s*:\s*["']([^"']+)["']/g)) {
    if (m[1]) events.add(m[1]);
  }
  for (const m of content.matchAll(/(?:analytics|gtm|segment)\.track\(\s*["']([^"']+)["']/gi)) {
    if (m[1]) events.add(m[1]);
  }
  return [...events];
}

const KNOWN_SERVICES: Array<{
  name: string;
  category: IrIntegration["category"];
  pattern: RegExp;
}> = [
  { name: "Mercado Pago", category: "payment", pattern: /mercadopago|mercado.?pago/i },
  { name: "Stripe", category: "payment", pattern: /stripe/i },
  { name: "Pagar.me", category: "payment", pattern: /pagar\.?me/i },
  { name: "PagSeguro", category: "payment", pattern: /pagseguro|pagbank/i },
  { name: "Correios", category: "shipping", pattern: /correios/i },
  { name: "Melhor Envio", category: "shipping", pattern: /melhor.?envio/i },
  { name: "Bling", category: "erp", pattern: /\bbling\b/i },
  { name: "Tiny ERP", category: "erp", pattern: /tiny\.com|tinyerp/i },
  { name: "SendGrid", category: "email", pattern: /sendgrid/i },
  { name: "Mailchimp", category: "email", pattern: /mailchimp/i },
  { name: "Resend", category: "email", pattern: /\bresend\b/i },
  { name: "Algolia", category: "search", pattern: /algolia/i },
  { name: "WhatsApp", category: "messaging", pattern: /whatsapp|wa\.me/i },
  { name: "Google Analytics", category: "analytics", pattern: /gtag|google-?analytics|googletagmanager/i },
  { name: "Meta Pixel", category: "analytics", pattern: /\bfbq\b|facebook.*pixel|meta.*pixel/i },
  { name: "Hotjar", category: "analytics", pattern: /hotjar/i },
  { name: "Sentry", category: "other", pattern: /sentry/i },
  { name: "ViaCEP", category: "shipping", pattern: /viacep/i },
  // Plataforma de origem headless: a vitrine já consome outra plataforma.
  { name: "Shopify Storefront API", category: "other", pattern: /shopify|myshopify/i },
  { name: "VTEX", category: "other", pattern: /\bvtex\b/i },
  { name: "WooCommerce", category: "other", pattern: /woocommerce/i },
  { name: "Magento", category: "other", pattern: /magento/i },
  { name: "Saleor", category: "other", pattern: /saleor/i },
  { name: "Medusa", category: "other", pattern: /medusa/i },
  { name: "Contentful", category: "other", pattern: /contentful/i },
  { name: "Sanity", category: "other", pattern: /\bsanity\b/i },
  { name: "Strapi", category: "other", pattern: /strapi/i },
];

function envKeyNames(content: string): string[] {
  const keys = new Set<string>();
  for (const m of content.matchAll(/(?:process\.env|import\.meta\.env)\.([A-Z][A-Z0-9_]*)/g)) {
    if (m[1]) keys.add(m[1]);
  }
  for (const m of content.matchAll(/environment\.([a-zA-Z][a-zA-Z0-9]*)/g)) {
    if (m[1]) keys.add(`environment.${m[1]}`);
  }
  return [...keys];
}

function safeUrlLabel(raw: string): string {
  // Nunca carregar query string (pode ter chave) para evidência/relatório.
  const withoutQuery = raw.split(/[?#]/)[0] ?? raw;
  return withoutQuery.slice(0, 120);
}

/**
 * Integrações detectadas no frontend: serviços conhecidos (por nome/host/
 * dependência), chamadas de API (fetch/axios/$fetch/useFetch/HttpClient) e
 * analytics. Só nomes de chave de configuração — nunca valores.
 */
export function detectFrontendIntegrations(files: ScannedFile[]): IrIntegration[] {
  const byName = new Map<string, IrIntegration>();
  const add = (
    name: string,
    category: IrIntegration["category"],
    confidence: number,
    file: ScannedFile,
    index: number,
    detail: string,
  ): void => {
    const id = `integration:${slugify(name)}`;
    const existing = byName.get(id);
    const evidence = { file: file.path, line: lineAt(file.content, index), detail };
    if (existing) {
      if (existing.evidence.length < 5) existing.evidence.push(evidence);
      for (const key of envKeyNames(file.content)) {
        if (!existing.configKeys.includes(key)) existing.configKeys.push(key);
      }
      existing.confidence = Math.max(existing.confidence, confidence);
      return;
    }
    byName.set(id, {
      id,
      name,
      category,
      configKeys: envKeyNames(file.content),
      confidence,
      evidence: [evidence],
    });
  };

  const deps = packageDeps(files);
  for (const file of files) {
    if (/\.(tsx|jsx|ts|js|vue|html)$/.test(file.path)) {
      for (const service of KNOWN_SERVICES) {
        const m = service.pattern.exec(file.content);
        if (m) {
          add(service.name, service.category, 0.85, file, m.index ?? 0, `Referência a ${service.name} no frontend`);
        }
      }
      const callPattern =
        /(?:\bfetch|\baxios(?:\.(?:get|post|put|patch|delete))?|\$fetch|\buseFetch|\buseAsyncData|this\.http\.(?:get|post|put|patch|delete)|\bhttp\.(?:get|post|put|patch|delete))\s*(?:<[^>]*>)?\(\s*[`"']([^`"']+)[`"']/g;
      for (const m of file.content.matchAll(callPattern)) {
        const url = m[1] ?? "";
        if (!url || url.startsWith("data:")) continue;
        const known = KNOWN_SERVICES.find((s) => s.pattern.test(url));
        if (known) {
          add(known.name, known.category, 0.9, file, m.index ?? 0, `Chamada de API para ${known.name}: ${safeUrlLabel(url)}`);
        } else if (/^\/?api\//.test(url) || url.includes("/api/")) {
          add("API própria da loja", "other", 0.75, file, m.index ?? 0, `Chamada para API própria: ${safeUrlLabel(url)}`);
        } else if (/^https?:\/\//.test(url)) {
          let host = url;
          try {
            host = new URL(url).host;
          } catch {
            host = safeUrlLabel(url);
          }
          add(`API externa (${host})`, "other", 0.7, file, m.index ?? 0, `Chamada HTTP externa: ${safeUrlLabel(url)}`);
        }
      }
    }
    if (/(^|\/)package\.json$/.test(file.path)) {
      for (const dep of deps) {
        const known = KNOWN_SERVICES.find((s) => s.pattern.test(dep));
        if (known) {
          const index = file.content.indexOf(dep);
          add(known.name, known.category, 0.8, file, Math.max(0, index), `Dependência ${dep} no package.json`);
        }
      }
    }
  }
  return [...byName.values()].sort((a, b) => a.id.localeCompare(b.id));
}
