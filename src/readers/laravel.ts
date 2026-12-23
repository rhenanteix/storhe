import type { ScannedFile } from "../scanner";
import type {
  HumanQuestion,
  IrCodeMethod,
  IrCodeUnit,
  IrIntegration,
  IrModel,
  IrRelationship,
  IrRoute,
  IrTable,
  RuleIntent,
  RuleIntentKind,
} from "../store-ir-v1";
import { lineAt, slugify, type ReaderContext, type ReaderFragment, type StoreReader } from "./sdk";

/**
 * Leitor Laravel profundo em TypeScript determinístico (sem LLM).
 *
 * Honestidade: isto é heurística textual estruturada (regex sobre código
 * bem-formado de Laravel), NÃO é AST de PHP. O worker PHP com
 * nikic/php-parser pluga depois pelo mesmo contrato (sdk.ts) e sobe a
 * profundidade para "ast-nativa". Enquanto isso, cada item carrega evidência
 * arquivo:linha e confiança; regra ambígua vira pergunta para humano.
 *
 * Segurança: nunca lê .env (o scanner nem entrega), nunca captura valores de
 * config — só nomes de chave e de dependência.
 */

function areaOf(uri: string, name?: string, filePath?: string): IrRoute["area"] {
  const p = uri.toLowerCase();
  const n = (name ?? "").toLowerCase();
  const f = (filePath ?? "").toLowerCase();
  // Em loja modular (Bagisto) o prefixo admin vem de config('app.admin_url')
  // num arquivo que faz require dos demais: a URI lida não traz /admin, mas
  // o nome da rota (admin.*) e o pacote (Admin) denunciam a área.
  if (p.startsWith("/admin") || n.startsWith("admin.") || /\/(admin|installer)\//.test(f)) return "admin";
  if (p.startsWith("/api") || /(^|\/)api\.php$/.test(f)) return "api";
  if (/checkout|carrinho|cart|finalizar/.test(p)) return "checkout";
  if (/minha-conta|account|login|register|cadastro|perfil|customer/.test(p)) return "account";
  return "storefront";
}

interface RouteGroupContext {
  start: number;
  end: number;
  prefix?: string;
  controller?: string;
  namePrefix?: string;
}

/** Fim (índice do `}`) de um bloco balanceado a partir do `{` em `open`. */
function balancedEnd(content: string, open: number): number {
  let depth = 0;
  let quote = "";
  for (let i = open; i < content.length; i += 1) {
    const ch = content[i] ?? "";
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return content.length;
}

/**
 * Grupos de rota com prefixo/controller/nome:
 * Route::controller(X::class)->prefix('checkout/cart')->group(function () { … })
 * Route::prefix('catalog')->name('admin.catalog.')->group(…)
 * Route::group(['prefix' => 'admin'], function () { … })
 * Prefixo dinâmico (config(...)) não é inventado: fica de fora da URI e a
 * área é inferida pelo nome da rota/pacote.
 */
function routeGroups(content: string): RouteGroupContext[] {
  const groups: RouteGroupContext[] = [];
  // Cadeia restrita a métodos conhecidos com argumentos simples: padrão
  // genérico atravessava o grupo externo e engolia o interno.
  const chainPattern =
    /Route::((?:(?:prefix|controller|middleware|name|domain|where|withoutMiddleware)\((?:'[^']*'|"[^"]*"|[A-Za-z0-9_\\:,\s[\]]|config\([^)]*\))*\)\s*->\s*)*)group\s*\(\s*(?:\[([^\]]*)\]\s*,\s*)?function[^{]*\{/g;
  for (const m of content.matchAll(chainPattern)) {
    const chain = m[1] ?? "";
    const arrayAttrs = m[2] ?? "";
    const open = (m.index ?? 0) + m[0].length - 1;
    const group: RouteGroupContext = { start: m.index ?? 0, end: balancedEnd(content, open) };
    const prefix =
      /(?:^|->|::)prefix\(\s*'([^']*)'\s*\)/.exec(chain)?.[1] ??
      /'prefix'\s*=>\s*'([^']*)'/.exec(arrayAttrs)?.[1];
    if (prefix) group.prefix = prefix.replace(/^\/|\/$/g, "");
    const controller =
      /controller\(\s*([A-Za-z0-9_\\]+)::class\s*\)/.exec(chain)?.[1] ??
      /'controller'\s*=>\s*([A-Za-z0-9_\\]+)::class/.exec(arrayAttrs)?.[1];
    if (controller) group.controller = controller.split("\\").pop() ?? controller;
    const namePrefix =
      /(?:^|->|::)name\(\s*'([^']*)'\s*\)/.exec(chain)?.[1] ??
      /'as'\s*=>\s*'([^']*)'/.exec(arrayAttrs)?.[1];
    if (namePrefix) group.namePrefix = namePrefix;
    groups.push(group);
  }
  return groups;
}

function isRouteFile(path: string): boolean {
  // routes/web.php, Routes/store-front-routes.php, Routes/web/sales-routes.php
  return /(^|\/)[Rr]outes\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.php$/.test(path);
}

function parseRoutes(files: ScannedFile[]): IrRoute[] {
  const routes: IrRoute[] = [];
  const seen = new Set<string>();
  const usedIds = new Map<string, number>();
  for (const file of files) {
    if (!isRouteFile(file.path)) continue;
    const groups = routeGroups(file.content);
    const contextAt = (index: number): RouteGroupContext[] =>
      groups
        .filter((g) => index > g.start && index < g.end)
        .sort((a, b) => a.start - b.start);
    const pattern =
      /Route::(get|post|put|patch|delete|any|resource|apiResource|fallback)\(\s*(?:'([^']*)'|"([^"]*)")?\s*(?:,\s*(?:'([A-Za-z0-9_\\]+)@([A-Za-z0-9_]+)'|\[\s*([A-Za-z0-9_\\]+)::class\s*,\s*'([A-Za-z0-9_]+)'\]|'([A-Za-z0-9_]+)'|([A-Za-z0-9_\\]+)::class)|([A-Za-z0-9_\\]+)::class\s*\.\s*'@([A-Za-z0-9_]+)')?([^;]*);/g;
    for (const m of file.content.matchAll(pattern)) {
      const methodRaw = m[1] ?? "";
      const uriRaw = m[2] ?? m[3] ?? "";
      if (!methodRaw) continue;
      if (methodRaw !== "fallback" && m[2] === undefined && m[3] === undefined) continue;
      const index = m.index ?? 0;
      const context = contextAt(index);
      const prefixes = context.map((g) => g.prefix).filter(Boolean) as string[];
      const groupController = [...context].reverse().find((g) => g.controller)?.controller;
      const namePrefixes = context.map((g) => g.namePrefix).filter(Boolean) as string[];
      const method =
        methodRaw === "resource" || methodRaw === "apiResource"
          ? "RESOURCE"
          : methodRaw === "fallback"
            ? "ANY"
            : methodRaw.toUpperCase();
      const uriPath = [...prefixes, uriRaw.replace(/^\/|\/$/g, "")]
        .filter((part) => part.length > 0)
        .join("/");
      // Fallback resolve slug qualquer (PDP/PLP por url_key): URI é
      // placeholder, não a home.
      let uri =
        methodRaw === "fallback" ? "/{slug}" : uriPath ? `/${uriPath}` : "/";
      const tail = m[12] ?? "";
      const ownName = /->name\(\s*'([^']+)'\s*\)/.exec(tail)?.[1];
      const name = ownName ? `${namePrefixes.join("")}${ownName}` : undefined;
      const controller =
        (m[4] ?? m[6] ?? m[9] ?? m[10] ?? "").split("\\").pop() || groupController;
      const action = m[5] ?? m[7] ?? m[8] ?? m[11];
      // Prefixo admin dinâmico (config('app.admin_url')) num arquivo que
      // faz require dos demais: a URI lida está incompleta e colide com a
      // vitrine (/login do admin × /login da loja). Placeholder honesto
      // em vez de inventar o valor ou atribuir a URL errada à página.
      const dynamicAdminPrefix =
        (name ?? "").startsWith("admin.") && !uri.startsWith("/admin");
      if (dynamicAdminPrefix) {
        uri = `/{admin_url}${uri === "/" ? "" : uri}`;
      }
      const key = `${method} ${uri} ${name ?? ""} ${controller ?? ""}@${action ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const baseId = `route:${slugify(`${method}-${uri === "/" ? "root" : uri}`)}`;
      const count = (usedIds.get(baseId) ?? 0) + 1;
      usedIds.set(baseId, count);
      const route: IrRoute = {
        id: count > 1 ? `${baseId}-${count}` : baseId,
        method,
        uri,
        area: areaOf(uri, name, file.path),
        confidence: dynamicAdminPrefix ? 0.7 : name ? 0.95 : 0.9,
        evidence: [
          {
            file: file.path,
            line: lineAt(file.content, index),
            detail:
              `Route::${methodRaw}('${uriRaw}')` +
              (prefixes.length ? ` com prefixo de grupo '${prefixes.join("/")}'` : "") +
              (dynamicAdminPrefix ? " sob prefixo admin dinâmico {admin_url}" : ""),
          },
        ],
      };
      if (name) route.name = name;
      if (controller) route.controller = controller;
      if (action) route.action = action;
      routes.push(route);
    }
  }
  return routes.sort((a, b) => a.uri.localeCompare(b.uri) || a.method.localeCompare(b.method));
}

function inferredTable(modelName: string): string {
  const snake = modelName
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase();
  if (/(s|x|z|ch|sh)$/.test(snake)) return `${snake}es`;
  if (/[^aeiou]y$/.test(snake)) return `${snake.slice(0, -1)}ies`;
  return `${snake}s`;
}

function quotedList(block: string): string[] {
  return [...block.matchAll(/'([a-zA-Z0-9_]+)'/g)].map((m) => m[1] ?? "").filter(Boolean);
}

function parseModels(files: ScannedFile[]): IrModel[] {
  const models: IrModel[] = [];
  const nameCounts = new Map<string, number>();
  for (const file of files) {
    const m = /(?:^|\/)Models\/([A-Za-z0-9_]+)\.php$/.exec(file.path);
    if (m?.[1]) nameCounts.set(m[1], (nameCounts.get(m[1]) ?? 0) + 1);
  }
  for (const file of files) {
    const match = /(?:^|\/)Models\/([A-Za-z0-9_]+)\.php$/.exec(file.path);
    if (!match?.[1]) continue;
    const name = match[1];
    const tableMatch = /\$table\s*=\s*'([a-zA-Z0-9_]+)'/.exec(file.content);
    const fillableMatch = /\$fillable\s*=\s*\[([^\]]*)\]/.exec(file.content);
    const casts: Record<string, string> = {};
    const castsMatch = /\$casts\s*=\s*\[([^\]]*)\]/.exec(file.content);
    if (castsMatch?.[1]) {
      for (const pair of castsMatch[1].matchAll(/'([a-zA-Z0-9_]+)'\s*=>\s*'([^']+)'/g)) {
        if (pair[1] && pair[2]) casts[pair[1]] = pair[2];
      }
    }
    const relationships: IrRelationship[] = [];
    const relPattern =
      /function\s+([a-zA-Z0-9_]+)\s*\([^)]*\)\s*\{[^}]*?\$this->(belongsTo|hasMany|hasOne|belongsToMany|morphMany|morphTo)\(\s*([A-Za-z0-9_\\]+)::class/g;
    for (const rel of file.content.matchAll(relPattern)) {
      if (!rel[1] || !rel[2] || !rel[3]) continue;
      relationships.push({
        method: rel[1],
        type: rel[2],
        target: rel[3].split("\\").pop() ?? rel[3],
        evidence: [
          {
            file: file.path,
            line: lineAt(file.content, rel.index ?? 0),
            detail: `Relacionamento ${rel[1]}() ${rel[2]} ${rel[3]}`,
          },
        ],
      });
    }
    // Loja modular repete nome de model entre pacotes (Product em dois
    // módulos): o id ganha o namespace para não colidir na IR.
    const namespace = /^namespace\s+([A-Za-z0-9_\\]+);/m.exec(file.content)?.[1];
    const duplicated = (nameCounts.get(name) ?? 0) > 1;
    models.push({
      id:
        duplicated && namespace
          ? `model:${slugify(namespace)}-${slugify(name)}`
          : `model:${slugify(name)}`,
      name,
      table: tableMatch?.[1] ?? inferredTable(name),
      tableInferred: !tableMatch,
      fillable: fillableMatch?.[1] ? quotedList(fillableMatch[1]) : [],
      casts,
      relationships,
      confidence: tableMatch ? 0.95 : 0.8,
      evidence: [
        {
          file: file.path,
          line: lineAt(file.content, Math.max(0, file.content.indexOf(`class ${name}`))),
          detail: tableMatch ? `Model com $table='${tableMatch[1]}'` : "Model Eloquent (tabela inferida por convenção)",
        },
      ],
    });
  }
  return models.sort((a, b) => a.name.localeCompare(b.name));
}

function parseTables(files: ScannedFile[]): IrTable[] {
  const byName = new Map<string, IrTable>();
  for (const file of files) {
    if (!/[Mm]igrations\//.test(file.path) || !file.path.endsWith(".php")) continue;
    // Cada Schema::create('tabela', function (...) { ... }) é um bloco.
    const creates = [...file.content.matchAll(/Schema::create\(\s*'([a-zA-Z0-9_]+)'/g)];
    creates.forEach((create, idx) => {
      const tableName = create[1];
      if (!tableName) return;
      const start = create.index ?? 0;
      const end = creates[idx + 1]?.index ?? file.content.length;
      const block = file.content.slice(start, end);
      const columns: IrTable["columns"] = [];
      for (const col of block.matchAll(/\$table->([a-zA-Z]+)\(\s*(?:'([a-zA-Z0-9_]+)')?([^;]*);/g)) {
        const type = col[1] ?? "";
        const tail = col[3] ?? "";
        let colName = col[2];
        if (!colName) {
          if (type === "id") colName = "id";
          else if (type === "timestamps") {
            columns.push(
              { name: "created_at", type: "timestamp", nullable: true, unique: false, evidence: [{ file: file.path, line: lineAt(file.content, start + (col.index ?? 0)), detail: "$table->timestamps()" }] },
              { name: "updated_at", type: "timestamp", nullable: true, unique: false, evidence: [{ file: file.path, line: lineAt(file.content, start + (col.index ?? 0)), detail: "$table->timestamps()" }] },
            );
            continue;
          } else if (type === "softDeletes") colName = "deleted_at";
          else continue;
        }
        const column: IrTable["columns"][number] = {
          name: colName,
          type,
          nullable: /->nullable\(\)/.test(tail),
          unique: /->unique\(\)/.test(tail),
          evidence: [
            {
              file: file.path,
              line: lineAt(file.content, start + (col.index ?? 0)),
              detail: `$table->${type}('${colName}')`,
            },
          ],
        };
        const def = /->default\(\s*([^)]+)\)/.exec(tail);
        if (def?.[1]) column.default = def[1].trim();
        columns.push(column);
      }
      const existing = byName.get(tableName);
      if (existing) {
        // Mesma tabela criada/alterada em mais de uma migration: funde
        // colunas novas em vez de duplicar a tabela na IR.
        for (const column of columns) {
          if (!existing.columns.some((c) => c.name === column.name)) {
            existing.columns.push(column);
          }
        }
        return;
      }
      byName.set(tableName, {
        id: `table:${slugify(tableName)}`,
        name: tableName,
        columns,
        confidence: 0.95,
        evidence: [
          {
            file: file.path,
            line: lineAt(file.content, start),
            detail: `Schema::create('${tableName}')`,
          },
        ],
      });
    });
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const RULE_SIGNALS: Array<{ kind: RuleIntentKind; pattern: RegExp }> = [
  { kind: "discount", pattern: /\b(desconto|discount|promocao|preco_promocional)\b/i },
  { kind: "coupon", pattern: /\b(cupom|coupon|voucher)\b/i },
  { kind: "shipping", pattern: /\b(frete|shipping|prazo_entrega|correios|melhor_envio)\b/i },
  { kind: "pricing", pattern: /\b(preco|price|precificacao|tabela_preco|margem)\b/i },
  { kind: "payment", pattern: /\b(pagamento|payment|pix|boleto|cartao|gateway)\b/i },
  { kind: "tax", pattern: /\b(imposto|icms|ipi|tributo)\b/i },
  { kind: "stock", pattern: /\b(estoque|stock|inventario)\b/i },
  { kind: "loyalty", pattern: /\b(fidelidade|loyalty|cashback|pontos)\b/i },
  { kind: "subscription", pattern: /\b(assinatura|subscription|recorrencia)\b/i },
  { kind: "b2b", pattern: /\b(b2b|atacado|wholesale)\b/i },
];

function methodSignals(body: string): string[] {
  const kinds: string[] = [];
  for (const { kind, pattern } of RULE_SIGNALS) {
    if (pattern.test(body)) kinds.push(kind);
  }
  return kinds;
}

function parseCodeUnits(files: ScannedFile[]): IrCodeUnit[] {
  const units: IrCodeUnit[] = [];
  const unitNameCounts = new Map<string, number>();
  for (const file of files) {
    const m =
      /Controllers\/(?:[A-Za-z0-9_]+\/)*([A-Za-z0-9_]+)\.php$/.exec(file.path) ??
      /(?:[Ss]ervices|Helpers|Repositories|Carriers)\/(?:[A-Za-z0-9_]+\/)*([A-Za-z0-9_]+)\.php$/.exec(file.path);
    if (m?.[1]) unitNameCounts.set(m[1], (unitNameCounts.get(m[1]) ?? 0) + 1);
  }
  for (const file of files) {
    const controller = /Controllers\/(?:[A-Za-z0-9_]+\/)*([A-Za-z0-9_]+)\.php$/.exec(file.path);
    // Em loja modular a regra mora em Helpers/Repositories/Carriers, não
    // só em Services: entram como "service" com a origem na evidência.
    const service =
      /[Ss]ervices\/(?:[A-Za-z0-9_]+\/)*([A-Za-z0-9_]+)\.php$/.exec(file.path) ??
      /(?:Helpers|Repositories|Carriers)\/(?:[A-Za-z0-9_]+\/)*([A-Za-z0-9_]+)\.php$/.exec(file.path);
    const name = controller?.[1] ?? service?.[1];
    if (!name) continue;
    const methods: IrCodeMethod[] = [];
    const methodPattern =
      /(public|protected|private)\s+function\s+([a-zA-Z0-9_]+)\s*\(([^)]*)\)\s*(?::\s*([?A-Za-z0-9_\\]+))?\s*\{/g;
    const matches = [...file.content.matchAll(methodPattern)];
    matches.forEach((m, idx) => {
      if (!m[1] || !m[2]) return;
      const start = m.index ?? 0;
      const end = matches[idx + 1]?.index ?? file.content.length;
      const body = file.content.slice(start, end);
      const viewMatch = /return\s+view\(\s*'([^']+)'/.exec(body);
      const method: IrCodeMethod = {
        name: m[2],
        visibility: m[1],
        params: (m[3] ?? "").trim(),
        signals: methodSignals(body),
        evidence: [
          {
            file: file.path,
            line: lineAt(file.content, start),
            detail: `Método ${m[2]}()`,
          },
        ],
      };
      if (m[4]) method.returnType = m[4];
      if (viewMatch?.[1]) method.returnsView = viewMatch[1];
      methods.push(method);
    });
    units.push({
      id:
        (unitNameCounts.get(name) ?? 0) > 1
          ? `code:${slugify(name)}-${slugify(file.path.replace(/\.php$/, ""))}`
          : `code:${slugify(name)}`,
      name,
      kind: controller ? "controller" : "service",
      methods,
      confidence: 0.9,
      evidence: [
        {
          file: file.path,
          line: lineAt(file.content, Math.max(0, file.content.indexOf(`class ${name}`))),
          detail: controller ? "Controller Laravel" : "Service Laravel",
        },
      ],
    });
  }
  return units.sort((a, b) => a.name.localeCompare(b.name));
}

const INTEGRATION_PATTERNS: Array<{
  name: string;
  category: IrIntegration["category"];
  pattern: RegExp;
}> = [
  { name: "Mercado Pago", category: "payment", pattern: /mercado[_-]?pago|mercadopago/i },
  { name: "Stripe", category: "payment", pattern: /stripe/i },
  { name: "PagBank/PagSeguro", category: "payment", pattern: /pagbank|pagseguro/i },
  { name: "Asaas", category: "payment", pattern: /asaas/i },
  { name: "Pagar.me", category: "payment", pattern: /pagar\.?me/i },
  { name: "Correios", category: "shipping", pattern: /correios/i },
  { name: "Melhor Envio", category: "shipping", pattern: /melhor[_-]?envio/i },
  { name: "Bling", category: "erp", pattern: /\bbling\b/i },
  { name: "Tiny ERP", category: "erp", pattern: /tiny[_-]?erp|olist/i },
  { name: "Omie", category: "erp", pattern: /\bomie\b/i },
  { name: "Resend", category: "email", pattern: /\bresend\b/i },
  { name: "SendGrid", category: "email", pattern: /sendgrid/i },
  { name: "Google Analytics/GTM", category: "analytics", pattern: /google[_-]?analytics|gtag|googletagmanager/i },
  { name: "Meta Pixel", category: "analytics", pattern: /meta[_-]?pixel|facebook[_-]?pixel/i },
  { name: "Algolia", category: "search", pattern: /algolia/i },
  { name: "Amazon S3", category: "storage", pattern: /flysystem-aws|s3[_-]?bucket/i },
  { name: "Twilio/WhatsApp", category: "messaging", pattern: /twilio|whatsapp[^a-z]{0,20}(api|business|cloud)|wa\.me/i },
  { name: "Sentry", category: "other", pattern: /sentry/i },
  { name: "PayPal", category: "payment", pattern: /paypal/i },
  { name: "Razorpay", category: "payment", pattern: /razorpay/i },
  { name: "PayU", category: "payment", pattern: /\bpayu\b/i },
  { name: "PhonePe", category: "payment", pattern: /phonepe/i },
  { name: "Elasticsearch", category: "search", pattern: /elasticsearch|opensearch/i },
];

function parseIntegrations(files: ScannedFile[]): IrIntegration[] {
  const found = new Map<string, IrIntegration>();
  const add = (
    name: string,
    category: IrIntegration["category"],
    file: string,
    line: number,
    detail: string,
    configKey?: string,
  ): void => {
    const existing = found.get(name);
    if (existing) {
      if (!existing.evidence.some((e) => e.file === file && e.line === line)) {
        existing.evidence.push({ file, line, detail });
      }
      if (configKey && !existing.configKeys.includes(configKey)) {
        existing.configKeys.push(configKey);
      }
      return;
    }
    found.set(name, {
      id: `integration:${slugify(name)}`,
      name,
      category,
      configKeys: configKey ? [configKey] : [],
      confidence: 0.85,
      evidence: [{ file, line, detail }],
    });
  };

  for (const file of files) {
    // Dependências de qualquer composer.json (raiz ou pacote modular).
    if (/(^|\/)composer\.json$/.test(file.path)) {
      for (const { name, category, pattern } of INTEGRATION_PATTERNS) {
        const m = pattern.exec(file.content);
        if (m) add(name, category, file.path, lineAt(file.content, m.index), `Dependência que indica ${name}`);
      }
    }
    // Chaves de topo de config/*.php: só o NOME do serviço, nunca o valor.
    if (/(^|\/)[Cc]onfig\/[a-zA-Z0-9_-]+\.php$/.test(file.path)) {
      for (const m of file.content.matchAll(/^\s{0,4}'([a-zA-Z0-9_-]+)'\s*=>\s*\[/gm)) {
        const key = m[1];
        if (!key) continue;
        for (const { name, category, pattern } of INTEGRATION_PATTERNS) {
          if (pattern.test(key)) {
            add(name, category, file.path, lineAt(file.content, m.index ?? 0), `Chave de config '${key}' (valor não lido)`, key);
          }
        }
      }
    }
    // Nome de arquivo/pacote também é sinal (packages/.../Stripe/...).
    if (/[Ss]ervices\//.test(file.path) || /packages\//.test(file.path)) {
      for (const { name, category, pattern } of INTEGRATION_PATTERNS) {
        if (pattern.test(file.path)) {
          add(name, category, file.path, 1, `Service com nome de ${name}`);
        }
      }
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const VTEX_HOME: Record<RuleIntentKind, string> = {
  discount: "Promoção nativa VTEX (percentual por valor do carrinho) ou app VTEX IO se a regra tiver exceções",
  coupon: "Cupom/promoção nativa VTEX; códigos ativos recriados",
  shipping: "Logística VTEX (transportadora/tabela) + promoção de frete grátis; tabela própria vira app de shipping",
  pricing: "Pricing VTEX (preço fixo/tabela) ou app VTEX IO para regra customizada",
  payment: "Checkout e gateway nativos VTEX (configurar provedor; credenciais do cliente)",
  tax: "Revisão fiscal humana antes de configurar na VTEX",
  stock: "Estoque/logística nativos VTEX; conferir reserva/multi-CD",
  loyalty: "App VTEX IO ou app de mercado de fidelidade; saldos migram como dado",
  subscription: "App de assinatura VTEX IO/mercado; recorrências migram com cuidado",
  b2b: "VTEX B2B / tabelas de preço por cliente ou app VTEX IO",
  other: "Decisão manual: app VTEX IO, serviço externo ou descartar",
};

/**
 * Extrai regras como intenção (condição → efeito) dos services/controllers.
 * Padrões concretos (limiar + percentual, frete grátis, pontos) geram
 * confiança alta; sinal genérico sem número gera confiança baixa e pergunta.
 */
function parseRules(files: ScannedFile[]): { rules: RuleIntent[]; questions: HumanQuestion[] } {
  const rules: RuleIntent[] = [];
  const questions: HumanQuestion[] = [];
  const codeFiles = [...files].sort(
    (a, b) =>
      Number(/(?:[Ss]ervices|Helpers|Carriers)\//.test(b.path)) -
      Number(/(?:[Ss]ervices|Helpers|Carriers)\//.test(a.path)),
  ).filter(
    (f) =>
      f.path.endsWith(".php") &&
      !/(^|\/)(tests?|Factories|Seeders)\//.test(f.path) &&
      !f.path.endsWith(".blade.php") &&
      !/[Mm]igrations\//.test(f.path) &&
      !/(^|\/)[Cc]onfig\//.test(f.path) &&
      !isRouteFile(f.path),
  );

  const push = (rule: RuleIntent): void => {
    if (rules.some((r) => r.id === rule.id)) return;
    rules.push(rule);
    if (rule.confidence < 0.6) {
      questions.push({
        id: `q:${rule.id}`,
        topic: rule.id,
        question: `A regra "${rule.title}" (${rule.evidence[0]?.file ?? "?"}) tem condição/efeito que o motor não conseguiu extrair. Qual é a regra exata e ela continua valendo na loja nova?`,
        reason: "Sinal de regra detectado sem números/condição legíveis por heurística textual; AST PHP ou leitura humana necessária.",
        confidence: rule.confidence,
        evidence: rule.evidence,
      });
    }
  };

  const paymentMethods = new Map<string, { file: string; index: number }>();
  for (const file of files) {
    if (!/[Cc]onfig\/payment-methods\.php$/.test(file.path)) continue;
    for (const m of file.content.matchAll(/'code'\s*=>\s*'([a-z0-9_]+)'/g)) {
      if (m[1] && !paymentMethods.has(m[1])) {
        paymentMethods.set(m[1], { file: file.path, index: m.index ?? 0 });
      }
    }
  }
  if (paymentMethods.size > 0) {
    const methods = [...paymentMethods.keys()].sort();
    const first = paymentMethods.get(methods[0] ?? "");
    push({
      id: "rule:payment-methods-config",
      kind: "payment",
      title: `Meios de pagamento declarados: ${methods.join(", ")}`,
      condition: { type: "checkout", description: "Cliente finaliza a compra" },
      effect: {
        type: "payment_methods",
        value: methods.join(","),
        description: `Métodos ativos na configuração: ${methods.join(", ")} (credenciais do cliente, não migram)`,
      },
      vtexHome: VTEX_HOME.payment,
      confidence: 0.9,
      evidence: first
        ? [{ file: first.file, line: 1, detail: `payment-methods.php declara: ${methods.join(", ")}` }]
        : [],
    });
  }

  for (const file of codeFiles) {
    const content = file.content;
    const ev = (index: number, detail: string) => [
      { file: file.path, line: lineAt(content, index), detail },
    ];

    // Desconto progressivo: if ($subtotal >= 199) { ... * 0.10 }
    const thresholdDiscount =
      /if\s*\(\s*\$[a-zA-Z_]+\s*>=\s*([0-9]+(?:\.[0-9]+)?)\s*\)\s*\{[^}]*?\*\s*(0\.[0-9]+)/s.exec(content);
    if (thresholdDiscount?.[1] && thresholdDiscount[2] && /desconto|discount/i.test(content)) {
      const threshold = Number(thresholdDiscount[1]);
      const percent = Math.round(Number(thresholdDiscount[2]) * 100);
      push({
        id: `rule:discount-threshold-${threshold}`,
        kind: "discount",
        title: `Desconto de ${percent}% em compras a partir de R$ ${threshold}`,
        condition: { type: "subtotal_gte", value: threshold, description: `Subtotal maior ou igual a R$ ${threshold}` },
        effect: { type: "discount_percent", value: percent, description: `${percent}% de desconto sobre o subtotal` },
        vtexHome: VTEX_HOME.discount,
        confidence: 0.9,
        evidence: ev(thresholdDiscount.index, `Limiar R$ ${threshold} com fator ${thresholdDiscount[2]}`),
      });
    }

    // Cupom: parâmetro cupom/coupon_code + desconto
    const coupon = /\$cupom|desconto_percentual|codigo.*cupom|coupon_code/i.exec(content);
    const couponContext =
      /cart|checkout|promotion|coupon|cartrule/i.test(file.path) ||
      /\$cupom|desconto_percentual/.test(content);
    if (coupon && couponContext && /desconto|discount/i.test(content)) {
      push({
        id: "rule:coupon",
        kind: "coupon",
        title: "Cupom de desconto aplicado sobre o total",
        condition: { type: "coupon_code", description: "Cliente informa código de cupom válido" },
        effect: { type: "discount_percent", description: "Percentual do cupom sobre o total (valor exato por cupom, na tabela de cupons)" },
        vtexHome: VTEX_HOME.coupon,
        confidence: 0.75,
        evidence: ev(coupon.index, "Uso de cupom no cálculo de desconto"),
      });
    }

    // Frete grátis acima de limiar
    const freeShipping =
      /if\s*\(\s*\$[a-zA-Z_]+\s*>=\s*([0-9]+(?:\.[0-9]+)?)\s*\)\s*\{\s*return\s+0(?:\.0+)?\s*;/s.exec(content);
    if (freeShipping?.[1] && /frete|shipping/i.test(content)) {
      const threshold = Number(freeShipping[1]);
      push({
        id: `rule:free-shipping-${threshold}`,
        kind: "shipping",
        title: `Frete grátis em compras a partir de R$ ${threshold}`,
        condition: { type: "subtotal_gte", value: threshold, description: `Subtotal maior ou igual a R$ ${threshold}` },
        effect: { type: "free_shipping", value: 0, description: "Frete zerado" },
        vtexHome: VTEX_HOME.shipping,
        confidence: 0.9,
        evidence: ev(freeShipping.index, `Retorna frete 0 a partir de R$ ${threshold}`),
      });
    }

    // Tabela de frete própria por CEP/peso
    const shippingTable = /function\s+calcular\s*\([^)]*\$cep[^)]*\$peso/i.exec(content);
    if (shippingTable) {
      push({
        id: "rule:shipping-table",
        kind: "shipping",
        title: "Cálculo de frete próprio por CEP e peso",
        condition: { type: "cep_and_weight", description: "CEP de destino e peso do pedido" },
        effect: { type: "shipping_price", description: "Valor de frete pela tabela/fórmula própria da loja" },
        vtexHome: VTEX_HOME.shipping,
        confidence: 0.7,
        evidence: ev(shippingTable.index, "Método calcular(cep, peso) de frete"),
      });
    }

    // Fidelidade: pontos por valor e cashback percentual
    const points = /floor\(\s*\$[a-zA-Z_]+\s*\/\s*([0-9]+(?:\.[0-9]+)?)\s*\)/.exec(content);
    if (points?.[1] && /fidelidade|pontos|loyalty/i.test(content)) {
      const per = Number(points[1]);
      push({
        id: "rule:loyalty-points",
        kind: "loyalty",
        title: `Fidelidade: 1 ponto a cada R$ ${per} em compras`,
        condition: { type: "order_total", description: "Total do pedido confirmado" },
        effect: { type: "points_per_amount", value: per, description: `1 ponto por R$ ${per} (arredonda para baixo)` },
        vtexHome: VTEX_HOME.loyalty,
        confidence: 0.85,
        evidence: ev(points.index, `floor(total / ${per}) em serviço de fidelidade`),
      });
    }
    const cashback = /cashback[^}]*?\*\s*(0\.[0-9]+)/is.exec(content);
    if (cashback?.[1]) {
      const percent = Math.round(Number(cashback[1]) * 100);
      push({
        id: "rule:loyalty-cashback",
        kind: "loyalty",
        title: `Cashback de ${percent}% do total da compra`,
        condition: { type: "order_total", description: "Total do pedido confirmado" },
        effect: { type: "cashback_percent", value: percent, description: `${percent}% do total volta como crédito/pontos` },
        vtexHome: VTEX_HOME.loyalty,
        confidence: 0.85,
        evidence: ev(cashback.index, `Cashback com fator ${cashback[1]}`),
      });
    }

    // Pagamento: métodos aceitos
    const payment = /\b(pix|boleto|cartao)\b/i.exec(content);
    if (payment && /pagamento|payment|gateway|cobrar/i.test(content)) {
      const methods = ["pix", "boleto", "cartao"].filter((m) =>
        new RegExp(`\\b${m}\\b`, "i").test(content),
      );
      push({
        id: "rule:payment-methods",
        kind: "payment",
        title: `Meios de pagamento aceitos: ${methods.join(", ")}`,
        condition: { type: "checkout", description: "Cliente finaliza a compra" },
        effect: { type: "payment_methods", value: methods.join(","), description: `Aceita ${methods.join(", ")} via gateway` },
        vtexHome: VTEX_HOME.payment,
        confidence: 0.8,
        evidence: ev(payment.index, `Métodos citados: ${methods.join(", ")}`),
      });
    }

    // Motor de promoção por tipo de ação (cart rule modular):
    // by_percent / by_fixed / cart_fixed / buy_x_get_y no mesmo arquivo.
    const actionTypes = [
      ...new Set(
        [...content.matchAll(/'(by_percent|by_fixed|cart_fixed|buy_x_get_y)'/g)].map(
          (m) => m[1] ?? "",
        ),
      ),
    ].filter(Boolean);
    if (actionTypes.length >= 2 && /discount|desconto/i.test(content)) {
      const at = content.indexOf(`'${actionTypes[0]}'`);
      push({
        id: "rule:promotion-action-types",
        kind: "discount",
        title: `Motor de promoção com tipos de ação: ${actionTypes.join(", ")}`,
        condition: { type: "promotion_rule", description: "Regra de carrinho configurada pelo lojista (condições da regra)" },
        effect: {
          type: "discount_by_action_type",
          value: actionTypes.join(","),
          description: `Desconto aplicado conforme o tipo da regra (${actionTypes.join(", ")})`,
        },
        vtexHome: VTEX_HOME.discount,
        confidence: 0.85,
        evidence: ev(Math.max(0, at), `Tipos de ação de promoção: ${actionTypes.join(", ")}`),
      });
    }

    // Frete grátis como efeito de regra de carrinho (flag free_shipping).
    if (/free_shipping/.test(content) && /cart|rule/i.test(file.path)) {
      push({
        id: "rule:free-shipping-cart-rule",
        kind: "shipping",
        title: "Frete grátis por regra de carrinho configurada",
        condition: {
          type: "promotion_rule",
          description: "Regra de carrinho com free_shipping ativo e condições atendidas",
        },
        effect: { type: "free_shipping", value: 0, description: "Frete zerado pela regra" },
        vtexHome: VTEX_HOME.shipping,
        confidence: 0.85,
        evidence: ev(
          Math.max(0, content.indexOf("free_shipping")),
          "Flag free_shipping aplicada à taxa de envio selecionada",
        ),
      });
    }

    // Carrier de frete grátis / valor fixo (classe em Carriers/).
    if (/Carriers\//.test(file.path) && /function\s+calculate\s*\(/.test(content)) {
      const code = /protected\s+\$code\s*=\s*'([^']+)'/.exec(content)?.[1];
      const isFree = code === "free" || /class\s+Free\b/.test(content);
      const isFlat = /flatrate|flat_rate/i.test(code ?? "") || /class\s+FlatRate\b/.test(content);
      if (isFree || isFlat) {
        push({
          id: isFree ? "rule:shipping-free-carrier" : "rule:shipping-flat-rate",
          kind: "shipping",
          title: isFree
            ? "Método de envio com frete grátis (carrier próprio)"
            : "Método de envio com valor fixo (flat rate, por pedido ou por item)",
          condition: {
            type: "shipping_method_selected",
            description: "Cliente escolhe o método no checkout (disponibilidade por configuração)",
          },
          effect: {
            type: isFree ? "free_shipping" : "shipping_price",
            description: isFree
              ? "Frete zerado pelo método"
              : "Valor fixo configurado, multiplicado pela quantidade se for por item",
          },
          vtexHome: VTEX_HOME.shipping,
          confidence: 0.85,
          evidence: ev(
            Math.max(0, content.indexOf("function calculate")),
            `Carrier ${code ?? file.path} com calculate() próprio`,
          ),
        });
      }
    }

    // Preço especial com janela de vigência (special_price_from/to).
    if (/special_price_from/.test(content) && /special_price_to/.test(content)) {
      push({
        id: "rule:special-price-window",
        kind: "pricing",
        title: "Preço especial de produto com janela de vigência",
        condition: {
          type: "date_window",
          description: "Data atual dentro da janela special_price_from → special_price_to",
        },
        effect: {
          type: "special_price",
          description: "Preço especial substitui o preço normal (concorrendo com preço de regra de catálogo)",
        },
        vtexHome: VTEX_HOME.pricing,
        confidence: 0.85,
        evidence: ev(
          Math.max(0, content.indexOf("special_price_from")),
          "special_price com janela from/to no cálculo de preço",
        ),
      });
    }

    // Sinais genéricos restantes (sem padrão concreto acima): confiança
    // baixa + pergunta. Só para services, onde a regra costuma morar.
    const ruleDomainFile =
      /(?:[Ss]ervices|Helpers|Carriers|Repositories)\//.test(file.path) &&
      /cart|catalog|promotion|coupon|shipping|payment|tax|pricing|price|loyalty|discount|rule/i.test(
        file.path,
      );
    if (ruleDomainFile) {
      for (const { kind, pattern } of RULE_SIGNALS) {
        const m = pattern.exec(content) ?? pattern.exec(file.path);
        if (!m) continue;
        const covered = rules.some((r) => r.kind === kind);
        if (covered) continue;
        const base = file.path.split("/").pop()?.replace(/\.php$/, "") ?? file.path;
        push({
          id: `rule:${kind}-${slugify(base)}`,
          kind,
          title: `Sinal de regra de ${kind} em ${base} (intenção não extraída)`,
          vtexHome: VTEX_HOME[kind],
          confidence: 0.45,
          evidence: ev(Math.max(0, m.index), `Termo "${m[0].toLowerCase()}" sem condição/efeito legíveis`),
        });
      }
    }
  }

  return {
    rules: rules.sort((a, b) => a.id.localeCompare(b.id)),
    questions: questions.sort((a, b) => a.id.localeCompare(b.id)),
  };
}

export const laravelReader: StoreReader = {
  id: "laravel-ts",
  name: "Leitor Laravel (TypeScript determinístico)",
  capabilities: [
    {
      dimension: "backend",
      technology: "laravel",
      extracts: ["rotas", "models", "migrations/tabelas", "controllers/services", "regras como intenção", "integrações por nome de config/dependência"],
      depth: "heuristica-textual",
    },
    {
      dimension: "dados",
      technology: "eloquent-migrations",
      extracts: ["tabelas", "colunas", "tipos", "relacionamentos"],
      depth: "heuristica-textual",
    },
  ],
  supports(context: ReaderContext): boolean {
    return context.files.some(
      (f) =>
        (f.path === "composer.json" && f.content.includes("laravel/framework")) ||
        /(^|\/)routes\/web\.php$/.test(f.path),
    );
  },
  read(context: ReaderContext): ReaderFragment {
    const { rules, questions } = parseRules(context.files);
    const codeUnits = parseCodeUnits(context.files);
    // Service sem nenhum sinal de regra/integração é o resíduo honesto:
    // vira pergunta para humano, não some do relatório. Em loja modular
    // são centenas: acima de 15, agrupa numa pergunta só com exemplos,
    // para o relatório continuar legível sem esconder o resíduo.
    const unexplained = codeUnits.filter(
      (unit) =>
        unit.kind === "service" &&
        !unit.methods.some((m) => m.signals.length > 0) &&
        !rules.some((r) => r.evidence.some((e) => e.file === unit.evidence[0]?.file)),
    );
    if (unexplained.length <= 15) {
      for (const unit of unexplained) {
        questions.push({
          id: `q:${unit.id}`,
          topic: unit.id,
          question: `O service ${unit.name} não tem regra/integração reconhecida automaticamente. O que ele faz e qual é o destino dele na VTEX (app, serviço externo ou descartar)?`,
          reason: "Lógica customizada sem sinal legível por heurística textual; leitura humana ou AST PHP necessária.",
          confidence: 0.4,
          evidence: unit.evidence,
        });
      }
    } else {
      questions.push({
        id: "q:services-sem-sinal",
        topic: "code:services-sem-sinal",
        question:
          `${unexplained.length} services/helpers/repositories não têm regra/integração reconhecida automaticamente ` +
          `(ex.: ${unexplained.slice(0, 8).map((u) => u.name).join(", ")}). ` +
          "Quais deles carregam regra da loja que precisa migrar, e quais são infraestrutura descartável?",
        reason: "Lógica customizada sem sinal legível por heurística textual em escala modular; leitura humana ou AST PHP necessária.",
        confidence: 0.4,
        evidence: unexplained.slice(0, 8).flatMap((u) => u.evidence),
      });
    }
    return {
      routes: parseRoutes(context.files),
      models: parseModels(context.files),
      tables: parseTables(context.files),
      codeUnits,
      integrations: parseIntegrations(context.files),
      rules,
      questions,
    };
  },
};
