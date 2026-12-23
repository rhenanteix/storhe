import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runFastStoreSlice } from "../src/faststore-slice";
import { angularReader } from "../src/readers/angular";
import { reactReader } from "../src/readers/react";
import { vueReader } from "../src/readers/vue";
import { scanProject } from "../src/scanner";
import { validateStoreIrV1, type StoreIrV1 } from "../src/store-ir-v1";

const ROOT = join(__dirname, "..", "..");
const NEXT = join(ROOT, "fixtures", "mini-loja-next");
const NUXT = join(ROOT, "fixtures", "mini-loja-nuxt");
const ANGULAR = join(ROOT, "fixtures", "mini-loja-angular");
const LARAVEL = join(ROOT, "fixtures", "mini-loja-laravel");

function pageByUrl(ir: StoreIrV1, url: string) {
  return ir.presentation.pages.find((p) => p.url === url);
}

function interactionKinds(ir: StoreIrV1): Set<string> {
  return new Set(ir.presentation.interactions.map((i) => i.kind));
}

test("leitor React/Next: app router, páginas classificadas, SEO e candidateReuse", () => {
  const { storeIr, validation } = runFastStoreSlice(NEXT);
  assert.equal(validation.valid, true, validation.errors.join("; "));
  assert.deepEqual(storeIr.source.readersUsed, ["react-next-ts"]);
  assert.equal(storeIr.presentation.pages.length, 5);
  assert.equal(pageByUrl(storeIr, "/")?.type, "home");
  assert.equal(pageByUrl(storeIr, "/produtos")?.type, "plp");
  assert.equal(pageByUrl(storeIr, "/produtos/[slug]")?.type, "pdp");
  assert.equal(pageByUrl(storeIr, "/sobre")?.type, "content");
  assert.equal(pageByUrl(storeIr, "/checkout")?.classification, "discard");
  assert.equal(pageByUrl(storeIr, "/")?.title, "Mini Loja — ofertas da semana");
  assert.ok(pageByUrl(storeIr, "/")?.metaDescription?.includes("frete grátis"));
  assert.ok(pageByUrl(storeIr, "/produtos/[slug]")?.analyticsEvents?.includes("view_item"));
  // Componente React é candidato a reaproveitamento no FastStore.
  const reuse = storeIr.presentation.sections.filter((s) => s.candidateReuse);
  assert.ok(reuse.length >= 5, `candidateReuse=${reuse.length}`);
  assert.ok(reuse.every((s) => s.reuseNote && s.classification !== "native" && s.classification !== "discard"));
  assert.ok(storeIr.presentation.sections.some((s) => s.name === "product-card"));
  for (const section of storeIr.presentation.sections) {
    assert.ok(section.evidence[0]?.file && (section.evidence[0]?.line ?? 0) >= 1);
    assert.ok(!section.evidence[0]?.file.includes(".env"));
  }
});

test("leitor React/Next: interações, tokens e integrações com nome de chave, sem valor", () => {
  const { storeIr } = runFastStoreSlice(NEXT);
  const kinds = interactionKinds(storeIr);
  for (const kind of ["search", "add-to-cart", "newsletter", "shipping-calculator", "filter"]) {
    assert.ok(kinds.has(kind), `interação ${kind} não detectada`);
  }
  const tokens = storeIr.presentation.tokens;
  assert.equal(tokens.colors["cor-primaria"], "#14532d");
  assert.ok(tokens.breakpoints.includes(768));
  const api = storeIr.backend.integrations.find((i) => i.name === "API própria da loja");
  assert.ok(api, "integração API própria não detectada");
  assert.ok(api.configKeys.includes("NEXT_PUBLIC_API_URL"));
  assert.ok(storeIr.backend.integrations.some((i) => i.name === "Google Analytics"));
  assert.equal(storeIr.questions.length, 0);
});

test("leitor React/Next: supports falso sem JSX (projeto Laravel não regride)", () => {
  const scan = scanProject(LARAVEL);
  assert.equal(reactReader.supports({ files: scan.files, projectName: "mini-loja-laravel" }), false);
  assert.equal(vueReader.supports({ files: scan.files, projectName: "mini-loja-laravel" }), false);
  assert.equal(angularReader.supports({ files: scan.files, projectName: "mini-loja-laravel" }), false);
  const { storeIr } = runFastStoreSlice(LARAVEL);
  assert.equal(storeIr.presentation.pages.length, 6);
  assert.equal(storeIr.presentation.sections.length, 23);
});

test("leitor Vue/Nuxt: rotas por pages, SFC, SEO useHead e layout herdado", () => {
  const { storeIr, validation } = runFastStoreSlice(NUXT);
  assert.equal(validation.valid, true, validation.errors.join("; "));
  assert.deepEqual(storeIr.source.readersUsed, ["vue-nuxt-ts"]);
  assert.equal(storeIr.presentation.pages.length, 5);
  assert.equal(pageByUrl(storeIr, "/")?.type, "home");
  assert.equal(pageByUrl(storeIr, "/produtos")?.type, "plp");
  assert.equal(pageByUrl(storeIr, "/produtos/[slug]")?.type, "pdp");
  assert.equal(pageByUrl(storeIr, "/checkout")?.classification, "discard");
  assert.ok(pageByUrl(storeIr, "/")?.metaDescription?.includes("frete grátis"));
  assert.ok(pageByUrl(storeIr, "/produtos/[slug]")?.analyticsEvents?.includes("view_item"));
  // Vue regenera a partir da especificação: sem candidateReuse.
  assert.equal(storeIr.presentation.sections.filter((s) => s.candidateReuse).length, 0);
  assert.ok(storeIr.presentation.sections.some((s) => s.name === "product-card"));
});

test("leitor Vue/Nuxt: interações, tokens e integrações ($fetch/useFetch)", () => {
  const { storeIr } = runFastStoreSlice(NUXT);
  const kinds = interactionKinds(storeIr);
  for (const kind of ["search", "add-to-cart", "newsletter", "shipping-calculator", "filter"]) {
    assert.ok(kinds.has(kind), `interação ${kind} não detectada`);
  }
  assert.equal(storeIr.presentation.tokens.colors["cor-primaria"], "#14532d");
  assert.ok(storeIr.backend.integrations.some((i) => i.name === "API própria da loja"));
  assert.ok(storeIr.backend.integrations.some((i) => i.name === "Google Analytics"));
  assert.equal(storeIr.questions.length, 0);
});

test("leitor Angular: rotas, loadChildren resolvido, admin/checkout discard e pergunta do catch-all", () => {
  const { storeIr, validation } = runFastStoreSlice(ANGULAR);
  assert.equal(validation.valid, true, validation.errors.join("; "));
  assert.deepEqual(storeIr.source.readersUsed, ["angular-ts"]);
  assert.equal(storeIr.presentation.pages.length, 7);
  assert.equal(pageByUrl(storeIr, "/")?.type, "home");
  assert.equal(pageByUrl(storeIr, "/produtos")?.type, "plp");
  assert.equal(pageByUrl(storeIr, "/produtos/:slug")?.type, "pdp");
  assert.equal(pageByUrl(storeIr, "/checkout")?.classification, "discard");
  assert.equal(pageByUrl(storeIr, "/admin")?.classification, "discard");
  assert.equal(pageByUrl(storeIr, "/admin/produtos")?.type, "admin");
  assert.equal(storeIr.questions.length, 1);
  assert.ok(storeIr.questions[0]?.question.includes("**") || storeIr.questions[0]?.id.includes("catch-all"));
});

test("leitor Angular: SEO Title/Meta, interações, tokens SCSS e integrações", () => {
  const { storeIr } = runFastStoreSlice(ANGULAR);
  assert.equal(pageByUrl(storeIr, "/produtos/:slug")?.title, "Mochila urbana — Mini Loja");
  assert.ok(pageByUrl(storeIr, "/produtos/:slug")?.metaDescription?.includes("frete grátis"));
  assert.ok(pageByUrl(storeIr, "/produtos/:slug")?.analyticsEvents?.includes("view_item"));
  const kinds = interactionKinds(storeIr);
  for (const kind of ["search", "add-to-cart", "newsletter", "shipping-calculator", "filter", "variation"]) {
    assert.ok(kinds.has(kind), `interação ${kind} não detectada`);
  }
  assert.equal(storeIr.presentation.tokens.colors["cor-primaria"], "#14532d");
  assert.ok(storeIr.presentation.tokens.breakpoints.includes(640));
  assert.ok(storeIr.backend.integrations.some((i) => i.name === "Mercado Pago"));
  assert.ok(storeIr.backend.integrations.some((i) => i.name === "API própria da loja"));
  assert.equal(storeIr.presentation.sections.filter((s) => s.candidateReuse).length, 0);
});

test("ambiguidade vira pergunta: seção desconhecida nos três frameworks", () => {
  const cases: Array<{ files: Array<[string, string]> }> = [
    {
      files: [
        ["package.json", JSON.stringify({ dependencies: { next: "15", react: "19" } })],
        [
          "app/page.tsx",
          `import { WidgetMisterioso } from "../components/WidgetMisterioso";\nexport default function Home() { return <main><h1>Loja</h1><WidgetMisterioso /></main>; }`,
        ],
        [
          "components/WidgetMisterioso.tsx",
          `export function WidgetMisterioso() { return <div><h2>Algo especial da loja</h2><p>Comportamento próprio sem equivalente óbvio.</p></div>; }`,
        ],
      ],
    },
    {
      files: [
        ["package.json", JSON.stringify({ dependencies: { nuxt: "3", vue: "3" } })],
        ["pages/index.vue", `<template><main><h1>Loja</h1><WidgetMisterioso /></main></template>`],
        [
          "components/WidgetMisterioso.vue",
          `<template><div><h2>Algo especial da loja</h2><p>Comportamento próprio sem equivalente óbvio.</p></div></template>`,
        ],
      ],
    },
    {
      files: [
        ["package.json", JSON.stringify({ dependencies: { "@angular/core": "18" } })],
        [
          "src/app/app.routes.ts",
          `import { HomeComponent } from "./home.component";\nexport const routes = [{ path: "", component: HomeComponent }];`,
        ],
        [
          "src/app/home.component.ts",
          `import { Component } from "@angular/core";\n@Component({ selector: "app-home", template: "<main><h1>Loja</h1><app-widget-misterioso></app-widget-misterioso></main>" })\nexport class HomeComponent {}`,
        ],
        [
          "src/app/widget-misterioso.component.ts",
          `import { Component } from "@angular/core";\n@Component({ selector: "app-widget-misterioso", template: "<div><h2>Algo especial da loja</h2><p>Comportamento próprio sem equivalente óbvio.</p></div>" })\nexport class WidgetMisteriosoComponent {}`,
        ],
      ],
    },
  ];
  for (const { files } of cases) {
    const dir = mkdtempSync(join(ROOT, ".tmp-frontend-ambiguidade-"));
    try {
      for (const [path, content] of files) {
        mkdirSync(join(dir, path, ".."), { recursive: true });
        writeFileSync(join(dir, path), content);
      }
      const { storeIr } = runFastStoreSlice(dir);
      assert.ok(
        storeIr.questions.some((q) => q.question.includes("widget-misterioso") || q.topic.includes("widget")),
        `pergunta de ambiguidade não gerada: ${JSON.stringify(storeIr.questions)}`,
      );
      assert.equal(validateStoreIrV1(storeIr).valid, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("segurança: segredo de .env não vaza em IR nem artefatos das três origens", () => {
  const secret = "SEGREDO-QUE-NAO-PODE-VAZAR-12345";
  const cases: Array<{ files: Array<[string, string]> }> = [
    {
      files: [
        ["package.json", JSON.stringify({ dependencies: { next: "15", react: "19" } })],
        ["app/page.tsx", `export default function Home() { return <main><h1>Loja</h1></main>; }`],
      ],
    },
    {
      files: [
        ["package.json", JSON.stringify({ dependencies: { nuxt: "3", vue: "3" } })],
        ["pages/index.vue", `<template><main><h1>Loja</h1></main></template>`],
      ],
    },
    {
      files: [
        ["package.json", JSON.stringify({ dependencies: { "@angular/core": "18" } })],
        ["src/app/app.routes.ts", `import { HomeComponent } from "./home.component";\nexport const routes = [{ path: "", component: HomeComponent }];`],
        [
          "src/app/home.component.ts",
          `import { Component } from "@angular/core";\n@Component({ selector: "app-home", template: "<main><h1>Loja</h1></main>" })\nexport class HomeComponent {}`,
        ],
      ],
    },
  ];
  for (const { files } of cases) {
    const dir = mkdtempSync(join(ROOT, ".tmp-frontend-env-"));
    try {
      writeFileSync(join(dir, ".env"), `API_SECRET=${secret}\n`);
      writeFileSync(join(dir, ".env.local"), `TOKEN=${secret}\n`);
      for (const [path, content] of files) {
        mkdirSync(join(dir, path, ".."), { recursive: true });
        writeFileSync(join(dir, path), content);
      }
      const result = runFastStoreSlice(dir);
      const serialized = JSON.stringify(result.storeIr) + result.artifacts.map((a) => a.content).join("\n");
      assert.ok(!serialized.includes(secret), "segredo de .env vazou");
      assert.ok(!serialized.includes(".env"), "referência a .env vazou");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("FastStore gerado a partir de Next, Nuxt e Angular compila com tsc", () => {
  const tsc = join(ROOT, "node_modules", "typescript", "bin", "tsc");
  for (const fixture of [NEXT, NUXT, ANGULAR]) {
    const { artifacts } = runFastStoreSlice(fixture);
    const dir = mkdtempSync(join(ROOT, ".tmp-frontend-faststore-"));
    try {
      for (const artifact of artifacts) {
        const destination = join(dir, artifact.filename);
        mkdirSync(join(destination, ".."), { recursive: true });
        writeFileSync(destination, artifact.content);
      }
      execFileSync(process.execPath, [tsc, "-p", join(dir, "faststore", "tsconfig.json"), "--noEmit"], {
        stdio: "pipe",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
