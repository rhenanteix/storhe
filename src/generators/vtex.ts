import type { Artifact, Inventory } from "../types";
import { mapStorefrontPath, storefrontRoutes } from "./shared";

/**
 * Gerador VTEX a partir da Store IR.
 * Gera mapeamento de catálogo, redirects e esqueleto de app VTEX IO.
 * Não chama a API da VTEX nesta v0.
 */
export function generateVtex(inventory: Inventory): Artifact[] {
  const artifacts: Artifact[] = [];

  artifacts.push({
    filename: "vtex-catalog-mapping.json",
    contentType: "application/json",
    description:
      "Mapeamento entidade de origem → catálogo VTEX (departamento/categoria/produto/SKU), derivado da Store IR.",
    content:
      JSON.stringify(
        {
          target: "vtex",
          note: "Mapeamento de partida. Validar especificações, políticas comerciais e tabelas de preço na conta VTEX antes de importar.",
          entities: inventory.entities.map((e) => ({
            source: e.name,
            kind: e.kind,
            table: e.table ?? null,
            fields: e.fields,
            vtexResource:
              e.kind === "product"
                ? "Catalog: Product + SKU (+ especificações)"
                : e.kind === "category"
                  ? "Catalog: Department/Category"
                  : e.kind === "customer"
                    ? "Master Data: CL (clientes)"
                    : e.kind === "order"
                      ? "OMS: histórico de pedidos (consulta)"
                      : e.kind === "coupon"
                        ? "Promotions: cupom"
                        : e.kind === "page"
                          ? "CMS/FastStore: página"
                          : e.kind === "cart" || e.kind === "payment"
                            ? "Nativo da VTEX (não migrar código)"
                            : "Decisão manual (Master Data/app/descartar)",
          })),
          rules: inventory.rules.map((r) => ({
            kind: r.kind,
            signals: r.signals,
            vtexHome:
              r.kind === "payment" || r.kind === "stock"
                ? "Nativo (configurar)"
                : r.kind === "tax"
                  ? "Revisão fiscal humana"
                  : "Promoção nativa, pricing/shipping app ou app VTEX IO",
          })),
        },
        null,
        2,
      ) + "\n",
  });

  const redirects = storefrontRoutes(inventory)
    .map((r) => ({ from: r.path, to: mapStorefrontPath(r.path, "vtex"), type: 301 }))
    .filter((r) => r.from !== r.to);
  artifacts.push({
    filename: "vtex-redirects.json",
    contentType: "application/json",
    description:
      "Mapa de redirects 301 (URL antiga → VTEX). Heurística de partida: revisar um a um antes de publicar.",
    content: JSON.stringify({ redirects }, null, 2) + "\n",
  });

  artifacts.push({
    filename: "vtex-io-app/manifest.json",
    contentType: "application/json",
    description:
      "Esqueleto de manifest de app VTEX IO para as regras/integrações customizadas. Trocar vendor/name pelos da conta real antes de publicar.",
    content:
      JSON.stringify(
        {
          vendor: "suaempresa",
          name: "migracao-custom",
          version: "0.1.0",
          title: "Migração — regras customizadas",
          description:
            "App gerado como ponto de partida pelo motor de migração para abrigar regras e integrações da loja de origem. Revisar antes de publicar.",
          builders: { node: "6.x", store: "0.x" },
          dependencies: {},
          policies: [],
          $schema: "https://raw.githubusercontent.com/vtex/node-vtex-api/master/gen/manifest.schema",
        },
        null,
        2,
      ) + "\n",
  });

  const homeView = inventory.views.find((v) => /home|index|inicio/i.test(v.name));
  artifacts.push({
    filename: "vtex-io-app/store/interfaces.json",
    contentType: "application/json",
    description:
      `Esqueleto de interfaces de storefront (VTEX IO/FastStore) derivado da vitrine de origem${homeView ? ` (${homeView.name})` : ""}.`,
    content:
      JSON.stringify(
        {
          "store.home": {
            blocks: ["rich-text#titulo-migracao", "shelf#destaques-migracao"],
          },
          "shelf#destaques-migracao": {
            props: { title: "Destaques", maxItems: 8 },
          },
        },
        null,
        2,
      ) + "\n",
  });

  return artifacts;
}
