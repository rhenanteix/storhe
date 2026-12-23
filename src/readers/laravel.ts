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

function areaOf(uri: string): IrRoute["area"] {
  const p = uri.toLowerCase();
  if (p.startsWith("/admin")) return "admin";
  if (p.startsWith("/api")) return "api";
  if (/checkout|carrinho|cart|finalizar/.test(p)) return "checkout";
  if (/minha-conta|account|login|register|cadastro|perfil/.test(p)) return "account";
  return "storefront";
}

function parseRoutes(files: ScannedFile[]): IrRoute[] {
  const routes: IrRoute[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    if (!/(^|\/)routes\/[a-zA-Z0-9_-]+\.php$/.test(file.path)) continue;
    const pattern =
      /Route::(get|post|put|patch|delete|any|resource)\(\s*'([^']+)'\s*(?:,\s*(?:'([A-Za-z0-9_\\]+)@([A-Za-z0-9_]+)'|\[\s*([A-Za-z0-9_\\]+)::class\s*,\s*'([A-Za-z0-9_]+)'\]|([A-Za-z0-9_\\]+)::class))?([^;]*);/g;
    for (const m of file.content.matchAll(pattern)) {
      const methodRaw = m[1] ?? "";
      const uriRaw = m[2] ?? "";
      if (!methodRaw || !uriRaw) continue;
      const method = methodRaw === "resource" ? "RESOURCE" : methodRaw.toUpperCase();
      const uri = uriRaw.startsWith("/") ? uriRaw : `/${uriRaw}`;
      const key = `${method} ${uri}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const tail = m[8] ?? "";
      const nameMatch = /->name\(\s*'([^']+)'\s*\)/.exec(tail);
      const controller = (m[3] ?? m[5] ?? m[7] ?? "").split("\\").pop();
      const action = m[4] ?? m[6];
      const route: IrRoute = {
        id: `route:${slugify(`${method}-${uri === "/" ? "root" : uri}`)}`,
        method,
        uri,
        area: areaOf(uri),
        confidence: nameMatch ? 0.95 : 0.9,
        evidence: [
          {
            file: file.path,
            line: lineAt(file.content, m.index ?? 0),
            detail: `Route::${methodRaw}('${uriRaw}')`,
          },
        ],
      };
      if (nameMatch?.[1]) route.name = nameMatch[1];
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
    models.push({
      id: `model:${slugify(name)}`,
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
  const tables: IrTable[] = [];
  for (const file of files) {
    if (!file.path.includes("migrations/") || !file.path.endsWith(".php")) continue;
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
      tables.push({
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
  return tables.sort((a, b) => a.name.localeCompare(b.name));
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
  for (const file of files) {
    const controller = /Controllers\/([A-Za-z0-9_]+)\.php$/.exec(file.path);
    const service = /[Ss]ervices\/([A-Za-z0-9_]+)\.php$/.exec(file.path);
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
      id: `code:${slugify(name)}`,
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
  { name: "Twilio/WhatsApp", category: "messaging", pattern: /twilio|whatsapp/i },
  { name: "Sentry", category: "other", pattern: /sentry/i },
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
    // Dependências do composer.json (nomes, nunca valores de config).
    if (file.path === "composer.json") {
      for (const { name, category, pattern } of INTEGRATION_PATTERNS) {
        const m = pattern.exec(file.content);
        if (m) add(name, category, file.path, lineAt(file.content, m.index), `Dependência que indica ${name}`);
      }
    }
    // Chaves de topo de config/*.php: só o NOME do serviço, nunca o valor.
    if (/(^|\/)config\/[a-zA-Z0-9_-]+\.php$/.test(file.path)) {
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
    // Nome de arquivo de service também é sinal.
    if (/[Ss]ervices\//.test(file.path)) {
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
  const codeFiles = [...files].sort((a, b) =>
    Number(/[Ss]ervices\//.test(b.path)) - Number(/[Ss]ervices\//.test(a.path)),
  ).filter(
    (f) =>
      f.path.endsWith(".php") &&
      !f.path.endsWith(".blade.php") &&
      !f.path.includes("migrations/") &&
      !/(^|\/)config\//.test(f.path) &&
      !/(^|\/)routes\//.test(f.path),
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

    // Cupom: parâmetro cupom + percentual
    const coupon = /\$cupom|desconto_percentual|codigo.*cupom/i.exec(content);
    if (coupon && /desconto|discount/i.test(content)) {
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

    // Sinais genéricos restantes (sem padrão concreto acima): confiança
    // baixa + pergunta. Só para services, onde a regra costuma morar.
    if (/[Ss]ervices\//.test(file.path)) {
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
    // vira pergunta para humano, não some do relatório.
    for (const unit of codeUnits) {
      if (unit.kind !== "service") continue;
      const explained =
        unit.methods.some((m) => m.signals.length > 0) ||
        rules.some((r) => r.evidence.some((e) => e.file === unit.evidence[0]?.file));
      if (!explained) {
        questions.push({
          id: `q:${unit.id}`,
          topic: unit.id,
          question: `O service ${unit.name} não tem regra/integração reconhecida automaticamente. O que ele faz e qual é o destino dele na VTEX (app, serviço externo ou descartar)?`,
          reason: "Lógica customizada sem sinal legível por heurística textual; leitura humana ou AST PHP necessária.",
          confidence: 0.4,
          evidence: unit.evidence,
        });
      }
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
