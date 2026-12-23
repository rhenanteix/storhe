import type {
  Classification,
  ClassificationKind,
  Inventory,
  Target,
} from "./types";

/**
 * Classificador da Store IR: decide o destino de cada item inventariado.
 *
 * Princípio central: não traduzimos código linha a linha. Carrinho,
 * checkout, admin e pedidos próprios MORREM na migração (o destino já tem
 * os seus, melhores e mantidos por ele). O que tem valor é o dado, a
 * vitrine e a regra de negócio que diferencia a loja.
 */

const TARGET_NAME: Record<Target, string> = {
  shopify: "Shopify",
  vtex: "VTEX",
};

function slug(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function classify(inventory: Inventory, target: Target): Classification[] {
  const dest = TARGET_NAME[target];
  const items: Classification[] = [];

  const push = (
    category: Classification["category"],
    name: string,
    classification: ClassificationKind,
    confidence: number,
    effort: [number, number],
    rationale: string,
    evidence: Classification["evidence"],
  ): void => {
    items.push({
      id: `${category}:${slug(name)}`,
      category,
      name,
      classification,
      confidence,
      effortHoursEstimate: { min: effort[0], max: effort[1] },
      rationale,
      evidence,
    });
  };

  for (const entity of inventory.entities) {
    switch (entity.kind) {
      case "product":
      case "category":
        push("entity", entity.name, "migrate-data", 0.9, [4, 16],
          `Catálogo migra como dado para o ${dest} (produtos/variantes/coleções), com mapeamento de campos e imagens.`,
          entity.evidence);
        break;
      case "customer":
        push("entity", entity.name, "migrate-data", 0.85, [4, 12],
          `Clientes e endereços migram como dado. Senhas não migram: cliente redefine no primeiro acesso ao ${dest}.`,
          entity.evidence);
        break;
      case "order":
        push("entity", entity.name, "migrate-data", 0.8, [8, 24],
          `Histórico de pedidos migra como dado de consulta/atendimento; pedidos novos nascem no ${dest}.`,
          entity.evidence);
        break;
      case "coupon":
        push("entity", entity.name, "migrate-data", 0.75, [2, 8],
          `Cupons ativos são recriados no ${dest}; a regra por trás deles é classificada à parte.`,
          entity.evidence);
        break;
      case "cart":
        push("entity", entity.name, "discard", 0.95, [0, 1],
          `Carrinho próprio é descartado: usa-se o carrinho nativo do ${dest}. Não se traduz esse código.`,
          entity.evidence);
        break;
      case "payment":
        push("entity", entity.name, "native", 0.85, [1, 4],
          `Pagamento é nativo do ${dest} (gateway/checkout dele); só se configura o provedor.`,
          entity.evidence);
        break;
      case "shipment":
        push("entity", entity.name, "native", 0.7, [2, 8],
          `Envio/rastreio usa o fluxo nativo do ${dest} ou app de frete; histórico antigo fica como dado de consulta se necessário.`,
          entity.evidence);
        break;
      case "review":
        push("entity", entity.name, "migrate-data", 0.7, [2, 8],
          `Avaliações migram como dado para o app de reviews do ${dest}.`,
          entity.evidence);
        break;
      case "page":
        push("entity", entity.name, "migrate-data", 0.75, [2, 8],
          `Páginas/conteúdo migram como dado; o layout é recriado no tema.`,
          entity.evidence);
        break;
      default:
        push("entity", entity.name, "manual-rewrite", 0.4, [4, 24],
          `Entidade sem correspondência óbvia no ${dest}: um dev precisa decidir se vira metafield/campo customizado, app ou se morre.`,
          entity.evidence);
    }
  }

  for (const route of inventory.routes) {
    if (route.area === "admin") {
      push("route", `${route.method} ${route.path}`, "discard", 0.95, [0, 1],
        `Admin próprio é descartado: usa-se o painel nativo do ${dest}.`,
        route.evidence);
    } else if (route.area === "checkout") {
      push("route", `${route.method} ${route.path}`, "discard", 0.95, [0, 2],
        `Carrinho/checkout próprios são descartados: usa-se o checkout nativo do ${dest}.`,
        route.evidence);
    } else if (route.area === "api") {
      push("route", `${route.method} ${route.path}`, "manual-rewrite", 0.5, [4, 16],
        `API própria não tem equivalente automático: avaliar se o ${dest} cobre via API dele ou se vira serviço externo.`,
        route.evidence);
    } else if (route.area === "account") {
      push("route", `${route.method} ${route.path}`, "native", 0.85, [1, 4],
        `Conta/login do cliente é nativo do ${dest}.`,
        route.evidence);
    } else if (route.method === "GET" || route.method === "RESOURCE") {
      push("route", `${route.method} ${route.path}`, "generate-theme", 0.8, [2, 8],
        `Página da vitrine é recriada no tema do ${dest} e a URL antiga entra no mapa de redirects (SEO).`,
        route.evidence);
    } else {
      push("route", `${route.method} ${route.path}`, "manual-rewrite", 0.45, [2, 12],
        `Ação própria da loja: um dev avalia se o ${dest} cobre nativamente ou se vira app.`,
        route.evidence);
    }
  }

  for (const view of inventory.views) {
    if (view.area === "admin" || view.area === "checkout") {
      push("view", view.name, "discard", 0.9, [0, 1],
        `Tela de ${view.area === "admin" ? "admin" : "carrinho/checkout"} própria é descartada em favor da nativa do ${dest}.`,
        view.evidence);
    } else {
      push("view", view.name, "generate-theme", 0.75, [2, 12],
        `Vitrine (${view.technology}) é recriada como ${target === "shopify" ? "seção Liquid/Hydrogen" : "bloco VTEX IO/FastStore"}; a IA/gerador entrega a primeira versão e um dev revisa.`,
        view.evidence);
    }
  }

  for (const rule of inventory.rules) {
    const label = `Regra: ${rule.kind} (${rule.signals.join(", ")})`;
    switch (rule.kind) {
      case "payment":
        push("rule", label, "native", 0.8, [1, 4],
          `Pagamento/checkout é nativo do ${dest}; regra própria de gateway não é traduzida, só configurada.`,
          rule.evidence);
        break;
      case "stock":
        push("rule", label, "native", 0.65, [2, 8],
          `Estoque é nativo do ${dest}; conferir se há regra própria (reserva, multi-CD) que peça app.`,
          rule.evidence);
        break;
      case "discount":
      case "coupon":
        push("rule", label, "generate-app", 0.7, [4, 16],
          target === "shopify"
            ? "Desconto/cupom customizado vira desconto nativo ou Shopify Function; a regra precisa ser lida e validada contra pedidos antigos."
            : "Desconto/cupom customizado vira promoção nativa da VTEX ou app VTEX IO; validar contra pedidos antigos.",
          rule.evidence);
        break;
      case "shipping":
        push("rule", label, "generate-app", 0.65, [4, 20],
          `Frete customizado vira configuração/app de frete no ${dest}; tabela e prazos precisam de validação com CEPs reais.`,
          rule.evidence);
        break;
      case "pricing":
      case "b2b":
        push("rule", label, "generate-app", 0.6, [8, 32],
          `Preço customizado/B2B é regra que diferencia a loja: vira app/função no ${dest} com testes de paridade de preço.`,
          rule.evidence);
        break;
      case "tax":
        push("rule", label, "manual-rewrite", 0.5, [8, 32],
          `Regra fiscal brasileira exige revisão humana/contábil no ${dest}; não automatizar sem validação.`,
          rule.evidence);
        break;
      case "loyalty":
      case "subscription":
        push("rule", label, "generate-app", 0.6, [8, 32],
          `Fidelidade/assinatura vira app no ${dest} (próprio ou de mercado); saldos/recorrências migram com cuidado.`,
          rule.evidence);
        break;
      default:
        push("rule", label, "manual-rewrite", 0.4, [4, 16],
          `Regra sem classificação automática confiável: leitura humana necessária.`,
          rule.evidence);
    }
  }

  for (const integration of inventory.integrations) {
    if (integration.category === "analytics") {
      push("integration", integration.name, "native", 0.85, [1, 3],
        `Analytics/pixel é nativo via ${target === "shopify" ? "canal de vendas/GTM" : "VTEX IO/GTM"} no ${dest}; só reconfigurar IDs.`,
        integration.evidence);
    } else if (integration.category === "payment") {
      push("integration", integration.name, "native", 0.8, [1, 4],
        `Gateway de pagamento é configurado no checkout nativo do ${dest}; credenciais são do cliente e nunca passam pelo motor.`,
        integration.evidence);
    } else {
      push("integration", integration.name, "generate-app", 0.65, [8, 32],
        `Integração (${integration.category}) é refeita como app/serviço externo ligado ao ${dest}, com idempotência e reconciliação.`,
        integration.evidence);
    }
  }

  // Services que nenhuma regra/integração explicou são o resíduo honesto:
  // é onde mora a lógica que só um dev lendo o código classifica.
  const explainedFiles = new Set<string>();
  for (const rule of inventory.rules) rule.evidence.forEach((e) => explainedFiles.add(e.file));
  for (const integration of inventory.integrations) integration.evidence.forEach((e) => explainedFiles.add(e.file));
  for (const unit of inventory.codeUnits) {
    if (unit.kind !== "service") continue;
    const file = unit.evidence[0]?.file ?? "";
    if (explainedFiles.has(file)) continue;
    if (/cart|carrinho|checkout|admin/i.test(unit.name)) {
      push("code", unit.name, "discard", 0.85, [0, 1],
        `Service de carrinho/checkout/admin próprio é descartado em favor do nativo do ${dest}.`,
        unit.evidence);
    } else {
      push("code", unit.name, "manual-rewrite", 0.4, [4, 24],
        `Service sem regra/integração reconhecida automaticamente: um dev precisa ler e decidir o destino no ${dest}.`,
        unit.evidence);
    }
  }

  return items;
}
