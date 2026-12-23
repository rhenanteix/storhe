import { maskDocument, maskEmail } from "../readers/mysql-dump";
import type { StoreIrV1 } from "../store-ir-v1";

/**
 * Importador VTEX executável a partir da Store IR v1 com dados (--dump).
 *
 * Executa o plano em ordem de dependência (categorias → produtos → SKUs →
 * preços → estoque → clientes → pedidos → cupons) contra uma interface de
 * transporte:
 *
 * - Mock em memória: testes e demo, sem rede.
 * - HTTP real: APIs VTEX com credenciais SÓ de variáveis de ambiente
 *   (VTEX_ACCOUNT, VTEX_APP_KEY, VTEX_APP_TOKEN; VTEX_WAREHOUSE_ID opcional).
 *   Credencial nunca vai para arquivo, commit, estado ou log.
 *
 * Idempotência e retomada: o estado (mapa origem→destino + itens concluídos)
 * é persistido pelo chamador após cada item. Rodar de novo atualiza pelo
 * targetId gravado em vez de duplicar; após falha, retoma do item que faltou.
 *
 * HONESTIDADE: os payloads HTTP são modelos baseados nas APIs públicas da
 * VTEX e ainda NÃO foram validados contra uma conta VTEX real (homologação).
 * Trate a primeira execução real como validação assistida, conferindo cada
 * recurso na conta antes de confiar no restante.
 */

export type VtexResource =
  | "categories"
  | "products"
  | "skus"
  | "prices"
  | "stock"
  | "customers"
  | "orders"
  | "coupons";

export const VTEX_RESOURCE_ORDER: VtexResource[] = [
  "categories",
  "products",
  "skus",
  "prices",
  "stock",
  "customers",
  "orders",
  "coupons",
];

export interface VtexUpsertResult {
  targetId: string;
  action: "created" | "updated";
}

export interface VtexTransport {
  /** Nome curto para estado/relatório (nunca contém credencial). */
  name: string;
  upsert(
    resource: VtexResource,
    sourceId: string,
    payload: Record<string, unknown>,
    existingTargetId: string | undefined,
  ): Promise<VtexUpsertResult>;
}

export interface ImportStateEntry {
  resource: VtexResource;
  sourceId: string;
  targetId: string;
  action: "created" | "updated";
  at: string;
}

export interface ImportState {
  version: 1;
  target: "vtex";
  transport: string;
  /** Chave: `${resource}:${sourceId}`. Sem PII: só IDs. */
  entries: Record<string, ImportStateEntry>;
}

export function emptyImportState(transport: string): ImportState {
  return { version: 1, target: "vtex", transport, entries: {} };
}

export interface ImportItemResult {
  resource: VtexResource;
  sourceId: string;
  label: string;
  action: "created" | "updated" | "planned" | "error";
  targetId?: string;
  error?: string;
}

export interface ImportReport {
  mode: "dry-run" | "execute";
  transport: string;
  status: "concluido" | "interrompido" | "planejado";
  totals: Record<VtexResource, { created: number; updated: number; planned: number; errors: number }>;
  items: ImportItemResult[];
  warnings: string[];
}

interface ImportStep {
  resource: VtexResource;
  sourceId: string;
  label: string;
  buildPayload: (targetIdOf: (resource: VtexResource, sourceId: string) => string | undefined) => Record<string, unknown>;
}

function buildSteps(ir: StoreIrV1): ImportStep[] {
  const data = ir.data;
  if (!data) {
    throw new Error(
      "Store IR sem dados: rode a análise com --dump caminho.sql antes de importar.",
    );
  }
  const steps: ImportStep[] = [];
  const productById = new Map(data.products.map((p) => [p.id, p]));
  const customerById = new Map(data.customers.map((c) => [c.id, c]));

  for (const category of data.categories) {
    steps.push({
      resource: "categories",
      sourceId: category.id,
      label: category.name,
      buildPayload: (targetIdOf) => ({
        Name: category.name,
        Slug: category.slug ?? category.name,
        IsActive: true,
        ...(category.parentId
          ? { FatherCategoryId: targetIdOf("categories", category.parentId) ?? null }
          : {}),
      }),
    });
  }
  for (const product of data.products) {
    steps.push({
      resource: "products",
      sourceId: product.id,
      label: product.name,
      buildPayload: (targetIdOf) => ({
        Name: product.name,
        LinkId: product.slug ?? product.id,
        Description: product.description ?? "",
        CategoryId: product.categoryId
          ? (targetIdOf("categories", product.categoryId) ?? null)
          : null,
        IsActive: true,
        RefId: product.slug ?? `produto-${product.id}`,
      }),
    });
  }
  for (const sku of data.skus) {
    steps.push({
      resource: "skus",
      sourceId: sku.id,
      label: sku.name,
      buildPayload: (targetIdOf) => ({
        ProductId: targetIdOf("products", sku.productId) ?? null,
        Name: sku.name,
        RefId: sku.refId ?? sku.id,
        IsActive: true,
      }),
    });
  }
  for (const sku of data.skus) {
    const product = productById.get(sku.productId);
    const basePrice = sku.price ?? product?.pricePromo ?? product?.price ?? 0;
    const listPrice = product?.price ?? basePrice;
    steps.push({
      resource: "prices",
      sourceId: sku.id,
      label: `preço de ${sku.name}`,
      buildPayload: (targetIdOf) => ({
        skuId: targetIdOf("skus", sku.id) ?? null,
        costPrice: listPrice,
        listPrice,
        basePrice,
      }),
    });
  }
  for (const sku of data.skus) {
    steps.push({
      resource: "stock",
      sourceId: sku.id,
      label: `estoque de ${sku.name}`,
      buildPayload: (targetIdOf) => ({
        skuId: targetIdOf("skus", sku.id) ?? null,
        quantity: sku.stock ?? 0,
        unlimitedQuantity: false,
      }),
    });
  }
  for (const customer of data.customers) {
    steps.push({
      resource: "customers",
      sourceId: customer.id,
      // Label mascarado: relatório/log nunca mostram e-mail inteiro.
      label: `${customer.name} <${maskEmail(customer.email)}>`,
      buildPayload: () => ({
        email: customer.email,
        firstName: customer.name,
        ...(customer.document ? { document: customer.document } : {}),
        ...(customer.phone ? { phone: customer.phone } : {}),
        // Senha NÃO migra: cliente redefine no primeiro acesso.
      }),
    });
  }
  for (const order of data.orders) {
    const customer = order.customerId ? customerById.get(order.customerId) : undefined;
    steps.push({
      resource: "orders",
      sourceId: order.id,
      label: `pedido ${order.id} (${order.status})`,
      buildPayload: () => ({
        // Histórico para consulta/replay; payload-modelo, ver aviso do módulo.
        orderId: `origem-${order.id}`,
        clientEmail: customer?.email ?? null,
        status: order.status,
        value: Math.round(order.total * 100),
        discounts: Math.round(order.discount * 100),
        shippingValue: Math.round(order.shipping * 100),
        items: order.items.map((item) => ({
          productId: item.productId ?? null,
          quantity: item.quantity,
          price: Math.round(item.unitPrice * 100),
        })),
      }),
    });
  }
  for (const coupon of data.coupons) {
    steps.push({
      resource: "coupons",
      sourceId: coupon.id,
      label: coupon.code,
      buildPayload: () => ({
        couponCode: coupon.code,
        ...(coupon.percent !== undefined ? { discountPercent: coupon.percent } : {}),
        ...(coupon.amount !== undefined ? { discountAmount: coupon.amount } : {}),
        ...(coupon.expiresAt ? { expiration: coupon.expiresAt } : {}),
        isArchived: false,
      }),
    });
  }
  return steps.sort(
    (a, b) => VTEX_RESOURCE_ORDER.indexOf(a.resource) - VTEX_RESOURCE_ORDER.indexOf(b.resource),
  );
}

export interface RunImportOptions {
  transport?: VtexTransport;
  state: ImportState;
  dryRun: boolean;
  /** Chamado após cada item concluído para persistir o estado (retomada). */
  saveState?: (state: ImportState) => void;
}

export async function runVtexImport(
  ir: StoreIrV1,
  options: RunImportOptions,
): Promise<{ report: ImportReport; state: ImportState }> {
  const steps = buildSteps(ir);
  const state = options.state;
  const totals = Object.fromEntries(
    VTEX_RESOURCE_ORDER.map((r) => [r, { created: 0, updated: 0, planned: 0, errors: 0 }]),
  ) as ImportReport["totals"];
  const items: ImportItemResult[] = [];
  const warnings: string[] = [
    "Payloads VTEX são modelos ainda não validados contra conta VTEX real; primeira execução real é validação assistida em homologação.",
  ];
  if (!options.dryRun && !options.transport) {
    throw new Error("Execução real exige transporte (mock ou HTTP com credenciais de ambiente).");
  }
  if (
    !options.dryRun &&
    options.transport &&
    Object.keys(state.entries).length > 0 &&
    state.transport !== options.transport.name
  ) {
    throw new Error(
      `Estado de importação pertence ao transporte "${state.transport}", não a "${options.transport.name}". ` +
        "Use outro arquivo de estado para não misturar destinos.",
    );
  }

  const targetIdOf = (resource: VtexResource, sourceId: string): string | undefined =>
    state.entries[`${resource}:${sourceId}`]?.targetId;

  let status: ImportReport["status"] = options.dryRun ? "planejado" : "concluido";
  for (const step of steps) {
    const key = `${step.resource}:${step.sourceId}`;
    if (options.dryRun) {
      // Dry-run monta o payload (validando referências) mas não chama transporte.
      step.buildPayload(targetIdOf);
      totals[step.resource].planned += 1;
      items.push({ resource: step.resource, sourceId: step.sourceId, label: step.label, action: "planned" });
      continue;
    }
    const transport = options.transport as VtexTransport;
    try {
      const existingTargetId = targetIdOf(step.resource, step.sourceId);
      const payload = step.buildPayload(targetIdOf);
      const result = await transport.upsert(step.resource, step.sourceId, payload, existingTargetId);
      state.entries[key] = {
        resource: step.resource,
        sourceId: step.sourceId,
        targetId: result.targetId,
        action: result.action,
        at: new Date().toISOString(),
      };
      state.transport = transport.name;
      options.saveState?.(state);
      totals[step.resource][result.action] += 1;
      items.push({
        resource: step.resource,
        sourceId: step.sourceId,
        label: step.label,
        action: result.action,
        targetId: result.targetId,
      });
    } catch (error) {
      totals[step.resource].errors += 1;
      items.push({
        resource: step.resource,
        sourceId: step.sourceId,
        label: step.label,
        action: "error",
        error: error instanceof Error ? error.message : String(error),
      });
      status = "interrompido";
      warnings.push(
        `Execução interrompida em ${step.resource}:${step.sourceId}. Estado salvo até o item anterior; ` +
          "rodar de novo retoma daqui sem duplicar o que já entrou.",
      );
      break;
    }
  }

  return {
    report: {
      mode: options.dryRun ? "dry-run" : "execute",
      transport: options.dryRun ? "nenhum (dry-run)" : (options.transport?.name ?? "nenhum"),
      status,
      totals,
      items,
      warnings,
    },
    state,
  };
}

export function renderImportReport(report: ImportReport, ir: StoreIrV1): string {
  const lines: string[] = [];
  lines.push(`# Relatório de importação VTEX: ${ir.source.projectName}`);
  lines.push("");
  lines.push(
    report.mode === "dry-run"
      ? "Modo **dry-run**: nenhuma chamada foi feita; abaixo está o que seria importado, em ordem de dependência."
      : `Modo **execução** via transporte \`${report.transport}\`. Status: **${report.status}**.`,
  );
  lines.push("");
  lines.push("| Recurso | Criados | Atualizados | Planejados | Erros |");
  lines.push("| --- | ---: | ---: | ---: | ---: |");
  for (const resource of VTEX_RESOURCE_ORDER) {
    const t = report.totals[resource];
    lines.push(`| ${resource} | ${t.created} | ${t.updated} | ${t.planned} | ${t.errors} |`);
  }
  lines.push("");
  const errors = report.items.filter((i) => i.action === "error");
  if (errors.length > 0) {
    lines.push("## Erros");
    lines.push("");
    for (const item of errors) {
      lines.push(`- ${item.resource}:${item.sourceId} (${item.label}): ${item.error}`);
    }
    lines.push("");
  }
  if (ir.data && ir.data.customers.length > 0) {
    lines.push("## Clientes (mascarados)");
    lines.push("");
    for (const customer of ir.data.customers.slice(0, 20)) {
      const doc = customer.document ? `, documento ${maskDocument(customer.document)}` : "";
      lines.push(`- ${customer.name} <${maskEmail(customer.email)}>${doc}`);
    }
    lines.push("");
    lines.push("Senhas não migram: cada cliente redefine no primeiro acesso.");
    lines.push("");
  }
  lines.push("## Avisos");
  lines.push("");
  for (const warning of report.warnings) lines.push(`- ${warning}`);
  lines.push("");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Transporte mock (testes/demo, sem rede)
// ---------------------------------------------------------------------------

export interface MockTransportOptions {
  /** Chaves `${resource}:${sourceId}` que falham uma vez (simula queda/retomada). */
  failOnce?: Set<string>;
}

export class MockVtexTransport implements VtexTransport {
  readonly name = "mock";
  readonly store = new Map<string, { targetId: string; payload: Record<string, unknown> }>();
  private counter = 0;
  private readonly failOnce: Set<string>;

  constructor(options: MockTransportOptions = {}) {
    this.failOnce = new Set(options.failOnce ?? []);
  }

  async upsert(
    resource: VtexResource,
    sourceId: string,
    payload: Record<string, unknown>,
    existingTargetId: string | undefined,
  ): Promise<VtexUpsertResult> {
    const key = `${resource}:${sourceId}`;
    if (this.failOnce.has(key)) {
      this.failOnce.delete(key);
      throw new Error(`Falha simulada do mock em ${key} (para provar retomada).`);
    }
    const existing = this.store.get(key);
    if (existing || existingTargetId) {
      const targetId = existing?.targetId ?? (existingTargetId as string);
      this.store.set(key, { targetId, payload });
      return { targetId, action: "updated" };
    }
    this.counter += 1;
    const targetId = `mock-${resource}-${this.counter}`;
    this.store.set(key, { targetId, payload });
    return { targetId, action: "created" };
  }
}

// ---------------------------------------------------------------------------
// Transporte HTTP real (credenciais só de ambiente)
// ---------------------------------------------------------------------------

export interface VtexHttpConfig {
  account: string;
  appKey: string;
  appToken: string;
  warehouseId: string;
}

export function vtexConfigFromEnv(env: NodeJS.ProcessEnv = process.env): VtexHttpConfig {
  const missing = ["VTEX_ACCOUNT", "VTEX_APP_KEY", "VTEX_APP_TOKEN"].filter(
    (name) => !env[name]?.trim(),
  );
  if (missing.length > 0) {
    throw new Error(
      `Execução real recusada: faltam variáveis de ambiente ${missing.join(", ")}. ` +
        "Defina-as no ambiente (nunca em arquivo do repo) ou use --dry-run / --mock.",
    );
  }
  const account = (env["VTEX_ACCOUNT"] as string).trim();
  if (!/^[a-zA-Z0-9-]+$/.test(account)) {
    throw new Error("VTEX_ACCOUNT inválida: use só letras, números e hífen (nome da conta).");
  }
  return {
    account,
    appKey: env["VTEX_APP_KEY"] as string,
    appToken: env["VTEX_APP_TOKEN"] as string,
    warehouseId: env["VTEX_WAREHOUSE_ID"]?.trim() || "1_1",
  };
}

type FetchFn = typeof fetch;

/**
 * Transporte HTTP para as APIs VTEX. Endpoints e payloads são modelos das
 * APIs públicas, ainda não validados contra conta real — ver aviso do módulo.
 */
export class VtexHttpTransport implements VtexTransport {
  readonly name = "vtex-http";
  private readonly baseUrl: string;

  constructor(
    private readonly config: VtexHttpConfig,
    private readonly fetchFn: FetchFn = fetch,
  ) {
    this.baseUrl = `https://${config.account}.vtexcommercestable.com.br`;
  }

  private route(
    resource: VtexResource,
    payload: Record<string, unknown>,
    existingTargetId: string | undefined,
  ): { method: string; path: string; body: Record<string, unknown> } {
    switch (resource) {
      case "categories":
        return existingTargetId
          ? { method: "PUT", path: `/api/catalog/pvt/category/${existingTargetId}`, body: payload }
          : { method: "POST", path: "/api/catalog/pvt/category/", body: payload };
      case "products":
        return existingTargetId
          ? { method: "PUT", path: `/api/catalog/pvt/product/${existingTargetId}`, body: payload }
          : { method: "POST", path: "/api/catalog/pvt/product/", body: payload };
      case "skus":
        return existingTargetId
          ? { method: "PUT", path: `/api/catalog/pvt/stockkeepingunit/${existingTargetId}`, body: payload }
          : { method: "POST", path: "/api/catalog/pvt/stockkeepingunit/", body: payload };
      case "prices": {
        const skuId = String(payload["skuId"] ?? existingTargetId ?? "");
        return {
          method: "PUT",
          path: `/api/pricing/pvt/sku/${skuId}/fixed/1`,
          body: {
            costPrice: payload["costPrice"],
            listPrice: payload["listPrice"],
            basePrice: payload["basePrice"],
          },
        };
      }
      case "stock": {
        const skuId = String(payload["skuId"] ?? existingTargetId ?? "");
        return {
          method: "PUT",
          path: `/api/logistics/pvt/inventory/skus/${skuId}/warehouses/${this.config.warehouseId}`,
          body: {
            quantity: payload["quantity"],
            unlimitedQuantity: payload["unlimitedQuantity"] ?? false,
          },
        };
      }
      case "customers":
        return existingTargetId
          ? { method: "PATCH", path: `/api/dataentities/CL/documents/${existingTargetId}`, body: payload }
          : { method: "POST", path: "/api/dataentities/CL/documents", body: payload };
      case "orders":
        // Histórico de pedidos não tem importação simples no OMS: payload-modelo
        // para validação assistida; pode exigir app/serviço próprio na conta.
        return { method: "POST", path: "/api/oms/pvt/orders", body: payload };
      case "coupons":
        return { method: "POST", path: "/api/rnb/pvt/coupon/", body: payload };
    }
  }

  async upsert(
    resource: VtexResource,
    sourceId: string,
    payload: Record<string, unknown>,
    existingTargetId: string | undefined,
  ): Promise<VtexUpsertResult> {
    const { method, path, body } = this.route(resource, payload, existingTargetId);
    const response = await this.fetchFn(`${this.baseUrl}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "x-vtex-api-appkey": this.config.appKey,
        "x-vtex-api-apptoken": this.config.appToken,
      },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) {
      // Nunca inclui headers/credencial no erro; corpo truncado para diagnóstico.
      throw new Error(
        `VTEX ${method} ${path} respondeu ${response.status} para ${resource}:${sourceId}: ${text.slice(0, 300)}`,
      );
    }
    let targetId = existingTargetId;
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const candidate = parsed["Id"] ?? parsed["id"] ?? parsed["DocumentId"] ?? parsed["documentId"];
      if (candidate !== undefined && candidate !== null) targetId = String(candidate);
    } catch {
      // Resposta sem JSON (ex.: 204): mantém o targetId conhecido.
    }
    if (!targetId) {
      // Preço/estoque/cupom não devolvem ID próprio: usa o ID do SKU/código.
      targetId = String(payload["skuId"] ?? payload["couponCode"] ?? sourceId);
    }
    return { targetId, action: existingTargetId ? "updated" : "created" };
  }
}
