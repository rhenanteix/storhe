import type { ScannedFile } from "../scanner";
import type {
  ComponentClass,
  DesignTokens,
  HumanQuestion,
  IrInteraction,
  IrPage,
  IrSection,
  PageType,
} from "../store-ir-v1";
import { lineAt, slugify, type ReaderContext, type ReaderFragment, type StoreReader } from "./sdk";

/**
 * Leitor de apresentação Blade + CSS/Tailwind (TypeScript determinístico).
 *
 * Não converte Blade para React linha a linha: extrai a especificação da
 * experiência — páginas, seções, conteúdo, interações, tokens — para a
 * Store IR. O gerador FastStore constrói a vitrine nova a partir dela.
 * Heurística textual estruturada, com evidência arquivo:linha e confiança.
 */

function viewName(path: string): string {
  return path
    .replace(/^.*resources\/views\//, "")
    .replace(/\.blade\.php$/, "")
    .replace(/\//g, ".");
}

function pageTypeOf(view: string): PageType {
  const v = view.toLowerCase();
  if (v === "home" || v === "index" || v.endsWith(".home")) return "home";
  if (/checkout|carrinho|cart/.test(v)) return "checkout";
  if (/admin/.test(v)) return "admin";
  if (/conta|account|login/.test(v)) return "account";
  if (/busca|search/.test(v)) return "search";
  if (/(produtos?|products?|categorias?|categories)\.(index|lista|list)/.test(v)) return "plp";
  if (/(produtos?|products?)\.(show|detalhe|detail)/.test(v)) return "pdp";
  if (/paginas?|pages?|sobre|institucional|blog/.test(v)) return "content";
  return "other";
}

function stripTags(html: string): string {
  return html
    .replace(/\{\{--[\s\S]*?--\}\}/g, " ")
    .replace(/\{\{[\s\S]*?\}\}/g, " ")
    .replace(/@[a-zA-Z]+(\([^)]*\))?/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function headingsOf(content: string, tag: "h1" | "h2" | "h3"): string[] {
  const out: string[] = [];
  for (const m of content.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "gi"))) {
    const text = stripTags(m[1] ?? "");
    if (text) out.push(text);
  }
  return out;
}

function textsOf(content: string): string[] {
  const out: string[] = [];
  for (const m of content.matchAll(/<(p|blockquote|li)[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const text = stripTags(m[2] ?? "");
    if (text.length >= 12 && !out.includes(text)) out.push(text);
  }
  return out.slice(0, 12);
}

function interactionsOf(
  content: string,
  file: string,
  baseIndex: number,
): IrInteraction[] {
  const interactions: IrInteraction[] = [];
  for (const form of content.matchAll(/<form([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const attrs = form[1] ?? "";
    const inner = form[2] ?? "";
    const action = /action="([^"]*)"/.exec(attrs)?.[1];
    const method = (/method="([^"]*)"/i.exec(attrs)?.[1] ?? "GET").toUpperCase();
    const fields = [...inner.matchAll(/<(?:input|select|textarea)[^>]*\bname="([^"]+)"/gi)]
      .map((m) => m[1] ?? "")
      .filter(Boolean);
    const hay = `${action ?? ""} ${fields.join(" ")} ${stripTags(inner)}`.toLowerCase();
    let kind: IrInteraction["kind"] = "form";
    let description = `Formulário ${method} ${action ?? ""}`.trim();
    if (/newsletter|assinar/.test(hay)) {
      kind = "newsletter";
      description = "Assinatura de newsletter";
    } else if (/busca|search|\bq\b/.test(hay) && method === "GET") {
      kind = "search";
      description = "Busca de produtos";
    } else if (/carrinho|cart|comprar/.test(hay)) {
      kind = "add-to-cart";
      description = "Adicionar ao carrinho / comprar";
    } else if (/cep|frete/.test(hay)) {
      kind = "shipping-calculator";
      description = "Cálculo de frete e prazo por CEP";
    } else if (/categoria|ordenar|filtr/.test(hay)) {
      kind = "filter";
      description = "Filtros e ordenação da listagem";
    } else if (/variacao|tamanho/.test(hay)) {
      kind = "variation";
      description = "Seleção de variação do produto";
    }
    const interaction: IrInteraction = {
      kind,
      description,
      method,
      fields,
      evidence: [
        {
          file,
          line: lineAt(content, baseIndex + (form.index ?? 0)),
          detail: `Formulário ${method} ${action ?? "(sem action)"} campos: ${fields.join(", ") || "—"}`,
        },
      ],
    };
    if (action) interaction.action = action;
    interactions.push(interaction);
  }
  return interactions;
}

interface SectionDraft {
  name: string;
  kind: string;
  index: number;
  html: string;
  includes: string[];
}

function sectionDrafts(content: string): SectionDraft[] {
  const drafts: SectionDraft[] = [];
  // Blocos semânticos com class/id: <section class="hero">, <aside class="filtros">…
  const blockPattern = /<(section|aside|article|header|footer|nav)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  for (const m of content.matchAll(blockPattern)) {
    const tag = (m[1] ?? "").toLowerCase();
    const attrs = m[2] ?? "";
    const cls = /class="([^"]*)"/.exec(attrs)?.[1] ?? "";
    const idAttr = /id="([^"]*)"/.exec(attrs)?.[1] ?? "";
    const firstClass = cls.split(/\s+/).filter(Boolean)[0] ?? "";
    const name = idAttr || firstClass || tag;
    const includes = [...(m[3] ?? "").matchAll(/@include\(\s*'([^']+)'/g)]
      .map((i) => i[1] ?? "")
      .filter(Boolean);
    drafts.push({ name, kind: tag, index: m.index ?? 0, html: m[0], includes });
  }
  // Seções aninhadas (newsletter dentro do footer, frete dentro do artigo
  // da PDP) que o bloco externo consumiu: segunda passada só de <section>.
  for (const m of content.matchAll(/<section\b([^>]*)>([\s\S]*?)<\/section>/gi)) {
    const start = m.index ?? 0;
    if (drafts.some((d) => d.index === start)) continue;
    const cls = /class="([^"]*)"/.exec(m[1] ?? "")?.[1] ?? "";
    const name = cls.split(/\s+/).filter(Boolean)[0] ?? "section";
    const includes = [...(m[2] ?? "").matchAll(/@include\(\s*'([^']+)'/g)]
      .map((i) => i[1] ?? "")
      .filter(Boolean);
    drafts.push({ name, kind: "section", index: start, html: m[0], includes });
  }
  // Includes fora de bloco semântico viram seção própria (ex.: card solto).
  for (const m of content.matchAll(/@include\(\s*'([^']+)'/g)) {
    const inc = m[1] ?? "";
    if (!inc) continue;
    const inside = drafts.some(
      (d) => (m.index ?? 0) >= d.index && (m.index ?? 0) < d.index + d.html.length,
    );
    if (!inside) {
      drafts.push({
        name: inc.split(".").pop() ?? inc,
        kind: "include",
        index: m.index ?? 0,
        html: m[0],
        includes: [inc],
      });
    }
  }
  // Componentes Blade <x-...>
  for (const m of content.matchAll(/<x-([a-zA-Z0-9-]+)/g)) {
    if (!m[1]) continue;
    drafts.push({ name: m[1], kind: "component", index: m.index ?? 0, html: m[0], includes: [] });
  }
  return drafts.sort((a, b) => a.index - b.index);
}

function classifySection(
  draft: SectionDraft,
  pageType: PageType,
): { classification: ComponentClass; rationale: string; confidence: number } {
  const n = draft.name.toLowerCase();
  if (pageType === "checkout" || pageType === "admin") {
    return {
      classification: "discard",
      rationale: "Tela de checkout/admin própria é descartada: VTEX tem checkout e painel nativos.",
      confidence: 0.95,
    };
  }
  if (/topo|header|cabecalho|menu|rodape|footer/.test(n)) {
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
  if (/carrinho|cart|checkout/.test(n)) {
    return {
      classification: "native",
      rationale: "Carrinho/checkout são nativos da VTEX; não se traduz esse código.",
      confidence: 0.95,
    };
  }
  if (/filtro|filter|ordenar/.test(n)) {
    return {
      classification: "native",
      rationale: "Filtros/ordenação da listagem são nativos do FastStore + Intelligent Search.",
      confidence: 0.85,
    };
  }
  if (/frete|shipping|cep/.test(n)) {
    return {
      classification: "custom-component",
      rationale: "Calculadora de frete na PDP precisa de componente FastStore ligado à logística VTEX.",
      confidence: 0.8,
    };
  }
  if (/hero|banner|destaque|shelf|vitrine|depoimento|faq|newsletter|grade|produto-card|card|produto-detalhe|detalhe/.test(n)) {
    return {
      classification: "generated-section",
      rationale: "Seção de vitrine recriada como seção/componente FastStore com o conteúdo migrado.",
      confidence: 0.85,
    };
  }
  if (pageType === "content" || /institucional|sobre|conteudo|texto/.test(n)) {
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

function parsePagesAndSections(files: ScannedFile[]): {
  pages: IrPage[];
  sections: IrSection[];
  questions: HumanQuestion[];
} {
  const pages: IrPage[] = [];
  const sections: IrSection[] = [];
  const questions: HumanQuestion[] = [];

  const bladeFiles = files.filter((f) => f.path.endsWith(".blade.php"));
  const layoutFile = bladeFiles.find((f) => /layouts\//.test(f.path));
  const layoutSections: SectionDraft[] = layoutFile ? sectionDrafts(layoutFile.content) : [];

  for (const file of bladeFiles) {
    const view = viewName(file.path);
    if (/layouts\//.test(file.path) || /partials\//.test(file.path) || /components\//.test(file.path)) {
      continue;
    }
    const type = pageTypeOf(view);
    const pageId = `page:${slugify(view)}`;
    const layout = /@extends\(\s*'([^']+)'/.exec(file.content)?.[1];
    const title = /@section\(\s*'title'\s*,\s*'([^']+)'/.exec(file.content)?.[1];
    const meta = /@section\(\s*'meta_description'\s*,\s*'([^']+)'/.exec(file.content)?.[1];
    const h1 = headingsOf(file.content, "h1")[0];

    const drafts = sectionDrafts(file.content);
    // Páginas de vitrine herdam header/footer/newsletter do layout.
    const inherited =
      type === "checkout" || type === "admin"
        ? []
        : layoutSections.filter((d) => /topo|header|rodape|footer|newsletter|menu/.test(d.name.toLowerCase()));
    const wrap = (draft: SectionDraft) => ({
      draft,
      file: layoutFile?.path ?? file.path,
      content: layoutFile?.content ?? file.content,
    });
    const headerDrafts = inherited.filter((d) => /topo|header|menu/.test(d.name.toLowerCase()));
    const footerDrafts = inherited.filter((d) => !headerDrafts.includes(d));
    const allDrafts: Array<{ draft: SectionDraft; file: string; content: string }> = [
      ...headerDrafts.map(wrap),
      ...drafts.map((draft) => ({ draft, file: file.path, content: file.content })),
      ...footerDrafts.map(wrap),
    ];

    const sectionIds: string[] = [];
    const usedNames = new Map<string, number>();
    for (const { draft, file: draftFile, content: draftContent } of allDrafts) {
      const baseName = slugify(draft.name) || draft.kind;
      const count = (usedNames.get(baseName) ?? 0) + 1;
      usedNames.set(baseName, count);
      const sectionId = `section:${slugify(view)}:${baseName}${count > 1 ? `-${count}` : ""}`;
      const { classification, rationale, confidence } = classifySection(draft, type);
      const section: IrSection = {
        id: sectionId,
        pageId,
        name: draft.name,
        kind: draft.kind,
        classification,
        rationale,
        headings: [...headingsOf(draft.html, "h1"), ...headingsOf(draft.html, "h2"), ...headingsOf(draft.html, "h3")],
        texts: textsOf(draft.html),
        includes: draft.includes,
        interactions: interactionsOf(draft.html, draftFile, 0).map((i) => ({
          ...i,
          evidence: i.evidence.map((e) => ({
            ...e,
            line: lineAt(draftContent, draft.index + Math.max(0, draft.html.indexOf("<form"))),
          })),
        })),
        confidence,
        evidence: [
          {
            file: draftFile,
            line: lineAt(draftContent, draft.index),
            detail: `<${draft.kind} class="${draft.name}"> na view ${view}`,
          },
        ],
      };
      sections.push(section);
      sectionIds.push(sectionId);
      if (confidence < 0.6) {
        questions.push({
          id: `q:${sectionId}`,
          topic: sectionId,
          question: `A seção "${draft.name}" da página ${view} não tem correspondência óbvia no FastStore. Ela vira componente customizado, seção padrão ou sai da loja nova?`,
          reason: "Classificação de componente com confiança baixa por heurística textual.",
          confidence,
          evidence: section.evidence,
        });
      }
    }

    // Página sem bloco semântico detectado: seção única com o conteúdo.
    if (sectionIds.length === 0) {
      const sectionId = `section:${slugify(view)}:conteudo`;
      const classification: ComponentClass =
        type === "checkout" || type === "admin" ? "discard" : type === "content" ? "content" : "generated-section";
      sections.push({
        id: sectionId,
        pageId,
        name: "conteudo",
        kind: "page",
        classification,
        rationale:
          classification === "discard"
            ? "Tela própria de checkout/admin descartada em favor do nativo VTEX."
            : "Conteúdo da página migrado para o FastStore/Headless CMS.",
        headings: [...headingsOf(file.content, "h1"), ...headingsOf(file.content, "h2")],
        texts: textsOf(file.content),
        includes: [],
        interactions: interactionsOf(file.content, file.path, 0),
        confidence: 0.7,
        evidence: [{ file: file.path, line: 1, detail: `View Blade ${view}` }],
      });
      sectionIds.push(sectionId);
    }

    const pageClassification: ComponentClass =
      type === "checkout" || type === "admin"
        ? "discard"
        : type === "content"
          ? "content"
          : "generated-section";
    const page: IrPage = {
      id: pageId,
      type,
      view,
      sectionIds,
      classification: pageClassification,
      rationale:
        pageClassification === "discard"
          ? "Página de checkout/admin própria: descartar, VTEX já tem a dela."
          : pageClassification === "content"
            ? "Página institucional: conteúdo no Headless CMS + template FastStore."
            : "Página de vitrine recriada no FastStore a partir das seções extraídas.",
      confidence: type === "other" ? 0.55 : 0.85,
      evidence: [{ file: file.path, line: 1, detail: `View Blade ${view} (${type})` }],
    };
    if (layout) page.layout = layout;
    if (title) page.title = title;
    if (meta) page.metaDescription = meta;
    if (h1) page.h1 = h1;
    pages.push(page);
    if (page.confidence < 0.6) {
      questions.push({
        id: `q:${pageId}`,
        topic: pageId,
        question: `A página ${view} não foi reconhecida como home/PLP/PDP/institucional. Qual é o papel dela na loja nova?`,
        reason: "Tipo de página não inferível pelo nome da view.",
        confidence: page.confidence,
        evidence: page.evidence,
      });
    }
  }

  return {
    pages: pages.sort((a, b) => a.id.localeCompare(b.id)),
    // Seções mantêm a ordem da página (topo → conteúdo → rodapé).
    sections,
    questions: questions.sort((a, b) => a.id.localeCompare(b.id)),
  };
}

function parseTokens(files: ScannedFile[]): DesignTokens {
  const tokens: DesignTokens = {
    colors: {},
    fonts: {},
    radii: {},
    spacing: {},
    breakpoints: [],
    cssVariables: {},
    evidence: [],
  };
  for (const file of files) {
    if (/\.(css|scss)$/.test(file.path)) {
      for (const m of file.content.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/g)) {
        if (!m[1] || !m[2]) continue;
        const name = m[1];
        const value = m[2].trim();
        tokens.cssVariables[name] = value;
        const key = name.replace(/^--/, "");
        if (/cor|color/.test(key)) tokens.colors[key] = value;
        else if (/fonte|font/.test(key)) tokens.fonts[key] = value;
        else if (/raio|radius/.test(key)) tokens.radii[key] = value;
        else if (/espac|spacing|padding|margin/.test(key)) tokens.spacing[key] = value;
        tokens.evidence.push({
          file: file.path,
          line: lineAt(file.content, m.index ?? 0),
          detail: `Variável CSS ${name}`,
        });
      }
      for (const m of file.content.matchAll(/@media[^{]*min-width:\s*([0-9]+)px/g)) {
        const bp = Number(m[1]);
        if (bp && !tokens.breakpoints.includes(bp)) tokens.breakpoints.push(bp);
      }
      const fontFamily = /font-family:\s*([^;]+);/.exec(file.content);
      if (fontFamily?.[1] && !tokens.fonts["principal"]) {
        tokens.fonts["principal"] = fontFamily[1].replace(/var\([^)]*\)/g, "").trim() || fontFamily[1].trim();
      }
    }
    if (/tailwind\.config\.(js|ts)$/.test(file.path)) {
      for (const m of file.content.matchAll(/([a-zA-Z0-9_-]+)\s*:\s*"(#[0-9a-fA-F]{3,8})"/g)) {
        if (m[1] && m[2] && !tokens.colors[m[1]]) {
          tokens.colors[m[1]] = m[2];
          tokens.evidence.push({
            file: file.path,
            line: lineAt(file.content, m.index ?? 0),
            detail: `Cor Tailwind ${m[1]}`,
          });
        }
      }
      const font = /fontFamily:\s*\{[^}]*?([a-zA-Z0-9_-]+)\s*:\s*\[([^\]]+)\]/s.exec(file.content);
      if (font?.[1] && font[2] && !tokens.fonts[font[1]]) {
        tokens.fonts[font[1]] = font[2].replace(/"/g, "").trim();
      }
    }
  }
  tokens.breakpoints.sort((a, b) => a - b);
  // Evidência de tokens pode crescer; manter as primeiras 20.
  tokens.evidence = tokens.evidence.slice(0, 20);
  return tokens;
}

export const bladeReader: StoreReader = {
  id: "blade-css-ts",
  name: "Leitor de apresentação Blade + CSS/Tailwind (TypeScript determinístico)",
  capabilities: [
    {
      dimension: "frontend",
      technology: "blade",
      extracts: ["páginas", "seções/componentes classificados", "conteúdo", "formulários/interações", "SEO (title/meta/h1)"],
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
    return context.files.some((f) => f.path.endsWith(".blade.php"));
  },
  read(context: ReaderContext): ReaderFragment {
    const { pages, sections, questions } = parsePagesAndSections(context.files);
    return { pages, sections, tokens: parseTokens(context.files), questions };
  },
};
