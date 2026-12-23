import type { ScannedFile } from "./scanner";
import type {
  BusinessRule,
  CodeUnit,
  Entity,
  EntityKind,
  Integration,
  Inventory,
  RouteInfo,
  RuleKind,
  StackInfo,
  ViewInfo,
} from "./types";

/**
 * Analyzer determinístico (sem LLM nesta v0): lê manifestos, rotas, models,
 * migrations, views e nomes de dependências e monta o inventário canônico.
 * Toda detecção carrega evidência (arquivo + detalhe) para revisão humana.
 */

function parseJson(content: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(content);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function depNames(manifest: Record<string, unknown> | null, keys: string[]): string[] {
  if (!manifest) return [];
  const names: string[] = [];
  for (const key of keys) {
    const section = manifest[key];
    if (typeof section === "object" && section !== null) {
      names.push(...Object.keys(section as Record<string, unknown>));
    }
  }
  return names;
}

export function detectStack(files: ScannedFile[]): StackInfo {
  const languages = new Set<string>();
  const frameworks = new Set<string>();
  const dependencies = new Set<string>();
  let phpVersion: string | undefined;
  let nodeVersion: string | undefined;

  for (const file of files) {
    if (file.path.endsWith(".php")) languages.add("PHP");
    if (/\.(ts|tsx)$/.test(file.path)) languages.add("TypeScript");
    if (/\.(js|jsx)$/.test(file.path)) languages.add("JavaScript");
    if (file.path.endsWith(".vue")) languages.add("Vue");
  }

  const composer = files.find((f) => f.path === "composer.json");
  if (composer) {
    const manifest = parseJson(composer.content);
    const deps = depNames(manifest, ["require", "require-dev"]);
    deps.forEach((d) => dependencies.add(d));
    if (deps.includes("laravel/framework")) frameworks.add("Laravel");
    if (deps.includes("symfony/framework-bundle")) frameworks.add("Symfony");
    if (deps.some((d) => d.includes("magento"))) frameworks.add("Magento");
    if (deps.some((d) => d.includes("woocommerce"))) frameworks.add("WooCommerce");
    const require = manifest?.["require"];
    if (typeof require === "object" && require !== null) {
      const php = (require as Record<string, unknown>)["php"];
      if (typeof php === "string") phpVersion = php;
    }
  }

  const pkg = files.find((f) => f.path === "package.json");
  if (pkg) {
    const manifest = parseJson(pkg.content);
    const deps = depNames(manifest, ["dependencies", "devDependencies"]);
    deps.forEach((d) => dependencies.add(d));
    if (deps.includes("next")) frameworks.add("Next.js");
    if (deps.includes("nuxt")) frameworks.add("Nuxt");
    if (deps.includes("react")) frameworks.add("React");
    if (deps.includes("vue")) frameworks.add("Vue");
    if (deps.includes("@angular/core")) frameworks.add("Angular");
    if (deps.includes("express")) frameworks.add("Express");
    if (deps.includes("@nestjs/core")) frameworks.add("NestJS");
    if (deps.includes("typescript")) languages.add("TypeScript");
    const engines = manifest?.["engines"];
    if (typeof engines === "object" && engines !== null) {
      const node = (engines as Record<string, unknown>)["node"];
      if (typeof node === "string") nodeVersion = node;
    }
  }

  const stack: StackInfo = {
    languages: [...languages].sort(),
    frameworks: [...frameworks].sort(),
    dependencies: [...dependencies].sort(),
  };
  if (phpVersion) stack.phpVersion = phpVersion;
  if (nodeVersion) stack.nodeVersion = nodeVersion;
  return stack;
}

const ENTITY_PATTERNS: Array<{ kind: EntityKind; pattern: RegExp }> = [
  { kind: "product", pattern: /^(produtos?|products?|itens?|items?|skus?)$/i },
  { kind: "category", pattern: /^(categorias?|categories|category|departamentos?)$/i },
  { kind: "customer", pattern: /^(clientes?|customers?|usuarios?|users?|compradores?)$/i },
  { kind: "order", pattern: /^(pedidos?|orders?|vendas?|sales?)$/i },
  { kind: "coupon", pattern: /^(cupons?|cupom|coupons?|descontos?)$/i },
  { kind: "cart", pattern: /^(carrinhos?|carts?|cart_items?|carrinho_itens)$/i },
  { kind: "payment", pattern: /^(pagamentos?|payments?|transacoes|transactions?)$/i },
  { kind: "shipment", pattern: /^(envios?|shipments?|entregas?|fretes?|deliveries)$/i },
  { kind: "review", pattern: /^(avaliacoes|reviews?|comentarios?)$/i },
  { kind: "page", pattern: /^(paginas?|pages?|posts?|conteudos?)$/i },
];

function entityKind(name: string): EntityKind {
  const normalized = name.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
  for (const { kind, pattern } of ENTITY_PATTERNS) {
    if (pattern.test(normalized) || pattern.test(name)) return kind;
  }
  // Sufixos comuns: ProdutoVariacao, OrderItem etc.
  if (/produto|product/i.test(name)) return "product";
  if (/cliente|customer/i.test(name)) return "customer";
  if (/pedido|order/i.test(name)) return "order";
  if (/cupom|coupon/i.test(name)) return "coupon";
  if (/carrinho|cart/i.test(name)) return "cart";
  return "unknown";
}

function detectEntities(files: ScannedFile[]): Entity[] {
  const byName = new Map<string, Entity>();

  const normalize = (value: string): string =>
    value.toLowerCase().replace(/s$/, "");
  const upsert = (name: string, evidenceFile: string, detail: string, fields: string[] = [], table?: string): void => {
    // Model "Produto" (tabela produtos) e migration "produtos" são a mesma
    // entidade: funde por tabela ou por nome singular/plural.
    const key = normalize(name);
    const existing =
      byName.get(key) ??
      (table
        ? [...byName.values()].find((e) => e.table === table || normalize(e.name) === normalize(table))
        : undefined);
    if (existing) {
      existing.evidence.push({ file: evidenceFile, detail });
      for (const f of fields) if (!existing.fields.includes(f)) existing.fields.push(f);
      if (table && !existing.table) existing.table = table;
      return;
    }
    const entity: Entity = {
      name,
      kind: entityKind(name),
      fields: [...fields],
      evidence: [{ file: evidenceFile, detail }],
    };
    if (table) entity.table = table;
    byName.set(key, entity);
  };

  for (const file of files) {
    // Models Laravel: app/Models/Produto.php com $fillable
    const modelMatch = /(?:^|\/)Models\/([A-Za-z0-9_]+)\.php$/.exec(file.path);
    if (modelMatch?.[1]) {
      const fillable = /\$fillable\s*=\s*\[([^\]]*)\]/.exec(file.content);
      const fields = fillable?.[1]
        ? [...fillable[1].matchAll(/'([a-zA-Z0-9_]+)'/g)].map((m) => m[1] ?? "").filter(Boolean)
        : [];
      const tableMatch = /\$table\s*=\s*'([a-zA-Z0-9_]+)'/.exec(file.content);
      upsert(modelMatch[1], file.path, "Model detectado", fields, tableMatch?.[1]);
      continue;
    }
    // Migrations: Schema::create('produtos', ...) + $table->string('nome')
    if (/[Mm]igrations\//.test(file.path) && file.path.endsWith(".php")) {
      for (const create of file.content.matchAll(/Schema::create\(\s*'([a-zA-Z0-9_]+)'/g)) {
        const table = create[1];
        if (!table) continue;
        const columns = [...file.content.matchAll(/\$table->[a-zA-Z]+\(\s*'([a-zA-Z0-9_]+)'/g)]
          .map((m) => m[1] ?? "")
          .filter(Boolean);
        const name = table.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
        upsert(name, file.path, `Migration cria a tabela ${table}`, columns, table);
      }
      continue;
    }
    // Schema SQL solto
    if (file.path.endsWith(".sql")) {
      for (const create of file.content.matchAll(/CREATE TABLE(?: IF NOT EXISTS)?\s+`?([a-zA-Z0-9_]+)`?/gi)) {
        const table = create[1];
        if (table) upsert(table, file.path, `CREATE TABLE ${table}`, [], table);
      }
    }
  }

  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function routeArea(path: string): RouteInfo["area"] {
  const p = path.toLowerCase();
  if (p.startsWith("/admin") || p.includes("/admin/")) return "admin";
  if (p.startsWith("/api")) return "api";
  if (/checkout|finalizar|carrinho|cart/.test(p)) return "checkout";
  if (/minha-conta|account|login|register|cadastro|perfil/.test(p)) return "account";
  return "storefront";
}

function detectRoutes(files: ScannedFile[]): RouteInfo[] {
  const routes: RouteInfo[] = [];
  const seen = new Set<string>();

  const add = (method: string, path: string, file: string, detail: string): void => {
    const normalized = path.startsWith("/") ? path : `/${path}`;
    const key = `${method} ${normalized}`;
    if (seen.has(key)) return;
    seen.add(key);
    routes.push({
      method: method.toUpperCase(),
      path: normalized,
      area: routeArea(normalized),
      evidence: [{ file, detail }],
    });
  };

  for (const file of files) {
    if (/(^|\/)[Rr]outes\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.php$/.test(file.path)) {
      for (const m of file.content.matchAll(/Route::(get|post|put|patch|delete|any)\(\s*'([^']+)'/g)) {
        if (m[1] && m[2]) add(m[1], m[2], file.path, "Rota Laravel");
      }
      for (const m of file.content.matchAll(/Route::resource\(\s*'([^']+)'/g)) {
        if (m[1]) add("resource", m[1], file.path, "Route::resource Laravel");
      }
    }
    // Express/Fastify/Nest simples: app.get('/produtos', ...)
    if (/\.(js|ts)$/.test(file.path)) {
      for (const m of file.content.matchAll(/\b(?:app|router|server)\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/g)) {
        if (m[1] && m[2]) add(m[1], m[2], file.path, "Rota HTTP JS/TS");
      }
    }
    // Next.js app router: app/produtos/[slug]/page.tsx
    const nextPage = /(?:^|\/)app\/(.+)\/page\.(tsx|jsx)$/.exec(file.path);
    if (nextPage?.[1]) {
      add("get", `/${nextPage[1].replace(/\[([^\]]+)\]/g, "{$1}")}`, file.path, "Página Next.js (app router)");
    }
  }

  return routes.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

function detectViews(files: ScannedFile[]): ViewInfo[] {
  const views: ViewInfo[] = [];
  for (const file of files) {
    if (file.path.endsWith(".blade.php")) {
      const name = file.path.replace(/^.*[Rr]esources\/views\//, "").replace(/\.blade\.php$/, "");
      views.push({
        name,
        technology: "blade",
        area: routeArea(`/${name}`),
        evidence: [{ file: file.path, detail: "View Blade" }],
      });
    } else if (/(components|pages|views)\/[^/]+\.(tsx|jsx)$/.test(file.path)) {
      const name = file.path.split("/").pop()?.replace(/\.(tsx|jsx)$/, "") ?? file.path;
      views.push({
        name,
        technology: "react",
        area: routeArea(`/${file.path}`),
        evidence: [{ file: file.path, detail: "Componente/página React" }],
      });
    } else if (file.path.endsWith(".vue")) {
      const name = file.path.split("/").pop()?.replace(/\.vue$/, "") ?? file.path;
      views.push({
        name,
        technology: "vue",
        area: routeArea(`/${file.path}`),
        evidence: [{ file: file.path, detail: "Componente Vue" }],
      });
    }
  }
  return views.sort((a, b) => a.name.localeCompare(b.name));
}

const RULE_SIGNALS: Array<{ kind: RuleKind; pattern: RegExp }> = [
  { kind: "discount", pattern: /\b(desconto|discount|promocao|promoção|sale_price|preco_promocional)\b/i },
  { kind: "coupon", pattern: /\b(cupom|coupon|voucher|codigo_promocional)\b/i },
  { kind: "shipping", pattern: /\b(frete|shipping|calcula\w*frete|prazo_entrega|melhor_envio|correios)\b/i },
  { kind: "pricing", pattern: /\b(preco|preço|price|precificacao|tabela_preco|margem)\b/i },
  { kind: "payment", pattern: /\b(pagamento|payment|pix|boleto|cartao|gateway|checkout)\b/i },
  { kind: "tax", pattern: /\b(imposto|taxa|icms|ipi|tributo|tax)\b/i },
  { kind: "stock", pattern: /\b(estoque|stock|inventario|inventory|saldo_estoque)\b/i },
  { kind: "loyalty", pattern: /\b(fidelidade|loyalty|cashback|pontos|recompensa)\b/i },
  { kind: "subscription", pattern: /\b(assinatura|subscription|recorrencia|recorrência|clube)\b/i },
  { kind: "b2b", pattern: /\b(b2b|atacado|wholesale|preco_empresa|representante)\b/i },
];

function detectRules(files: ScannedFile[]): BusinessRule[] {
  const byKind = new Map<RuleKind, BusinessRule>();
  // Regra de negócio mora em controller/service/model, não em view.
  const codeFiles = files.filter(
    (f) =>
      (f.path.endsWith(".php") && !f.path.endsWith(".blade.php")) ||
      /\.(ts|js)$/.test(f.path),
  );
  for (const file of codeFiles) {
    if (/[Mm]igrations\//.test(file.path)) continue;
    for (const { kind, pattern } of RULE_SIGNALS) {
      const match = pattern.exec(file.content) ?? pattern.exec(file.path);
      if (!match) continue;
      const signal = match[0].toLowerCase();
      const existing = byKind.get(kind);
      if (existing) {
        if (!existing.signals.includes(signal)) existing.signals.push(signal);
        if (existing.evidence.length < 8 && !existing.evidence.some((e) => e.file === file.path)) {
          existing.evidence.push({ file: file.path, detail: `Termo "${signal}" no código` });
        }
      } else {
        byKind.set(kind, {
          kind,
          signals: [signal],
          evidence: [{ file: file.path, detail: `Termo "${signal}" no código` }],
        });
      }
    }
  }
  return [...byKind.values()].sort((a, b) => a.kind.localeCompare(b.kind));
}

const INTEGRATION_PATTERNS: Array<{
  name: string;
  category: Integration["category"];
  pattern: RegExp;
}> = [
  { name: "Stripe", category: "payment", pattern: /stripe/i },
  { name: "Mercado Pago", category: "payment", pattern: /mercado[_-]?pago|mercadopago/i },
  { name: "PagBank/PagSeguro", category: "payment", pattern: /pagbank|pagseguro/i },
  { name: "Asaas", category: "payment", pattern: /asaas/i },
  { name: "Pagar.me", category: "payment", pattern: /pagar\.?me/i },
  { name: "Melhor Envio", category: "shipping", pattern: /melhor[_-]?envio/i },
  { name: "Correios", category: "shipping", pattern: /correios/i },
  { name: "Bling", category: "erp", pattern: /\bbling\b/i },
  { name: "Tiny ERP", category: "erp", pattern: /tiny[_-]?erp|olist/i },
  { name: "Omie", category: "erp", pattern: /\bomie\b/i },
  { name: "Resend", category: "email", pattern: /\bresend\b/i },
  { name: "SendGrid", category: "email", pattern: /sendgrid/i },
  { name: "Mailgun", category: "email", pattern: /mailgun/i },
  { name: "Google Analytics/GTM", category: "analytics", pattern: /google[_-]?analytics|gtag|googletagmanager/i },
  { name: "Meta Pixel", category: "analytics", pattern: /meta[_-]?pixel|facebook[_-]?pixel|fbq\(/i },
  { name: "Algolia", category: "search", pattern: /algolia/i },
  { name: "Elasticsearch", category: "search", pattern: /elasticsearch|opensearch/i },
  { name: "Amazon S3", category: "storage", pattern: /aws[_-]?sdk|s3[_-]?bucket|league\/flysystem-aws/i },
  { name: "Twilio/WhatsApp", category: "messaging", pattern: /twilio|whatsapp[^a-z]{0,20}(api|business|cloud)|wa\.me/i },
  { name: "Sentry", category: "other", pattern: /sentry/i },
];

function detectIntegrations(files: ScannedFile[], stack: StackInfo): Integration[] {
  const found = new Map<string, Integration>();
  const haystacks: Array<{ text: string; file: string; detail: string }> = [
    ...stack.dependencies.map((d) => ({
      text: d,
      file: d.includes("/") ? "composer.json" : "package.json/composer.json",
      detail: `Dependência ${d}`,
    })),
    // Nomes de arquivo de config/service também são sinal (sem ler valores).
    ...files
      .filter((f) => /(Services|services|config|integrations)\//.test(f.path))
      .map((f) => ({ text: f.path, file: f.path, detail: "Arquivo de serviço/configuração" })),
  ];

  for (const { name, category, pattern } of INTEGRATION_PATTERNS) {
    for (const h of haystacks) {
      if (!pattern.test(h.text)) continue;
      const existing = found.get(name);
      if (existing) {
        if (!existing.evidence.some((e) => e.file === h.file)) {
          existing.evidence.push({ file: h.file, detail: h.detail });
        }
      } else {
        found.set(name, { name, category, evidence: [{ file: h.file, detail: h.detail }] });
      }
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function detectCodeUnits(files: ScannedFile[]): CodeUnit[] {
  const units: CodeUnit[] = [];
  for (const file of files) {
    const controller = /Controllers\/([A-Za-z0-9_]+)\.(php|ts|js)$/.exec(file.path);
    if (controller?.[1]) {
      units.push({
        name: controller[1],
        kind: "controller",
        evidence: [{ file: file.path, detail: "Controller" }],
      });
      continue;
    }
    const service = /[Ss]ervices\/([A-Za-z0-9_]+)\.(php|ts|js)$/.exec(file.path);
    if (service?.[1]) {
      units.push({
        name: service[1],
        kind: "service",
        evidence: [{ file: file.path, detail: "Service" }],
      });
    }
  }
  return units.sort((a, b) => a.name.localeCompare(b.name));
}

export function buildInventory(files: ScannedFile[], stack: StackInfo): Inventory {
  return {
    entities: detectEntities(files),
    routes: detectRoutes(files),
    views: detectViews(files),
    rules: detectRules(files),
    integrations: detectIntegrations(files, stack),
    codeUnits: detectCodeUnits(files),
  };
}
