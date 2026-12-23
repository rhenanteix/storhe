import type { Artifact, Inventory } from "../types";
import { mapStorefrontPath, storefrontRoutes, toCsv } from "./shared";

/**
 * Gerador Shopify a partir da Store IR.
 * Gera artefatos de partida (template CSV, redirects, seção Liquid,
 * mapa de migração). Não chama a API da Shopify nesta v0.
 */

const SHOPIFY_PRODUCT_HEADER = [
  "Handle",
  "Title",
  "Body (HTML)",
  "Vendor",
  "Product Category",
  "Type",
  "Tags",
  "Published",
  "Option1 Name",
  "Option1 Value",
  "Variant SKU",
  "Variant Inventory Qty",
  "Variant Price",
  "Variant Compare At Price",
  "Image Src",
  "SEO Title",
  "SEO Description",
  "Status",
];

export function generateShopify(inventory: Inventory): Artifact[] {
  const artifacts: Artifact[] = [];

  const product = inventory.entities.find((e) => e.kind === "product");
  const fieldNote = product
    ? `Campos detectados na origem (${product.name}): ${product.fields.join(", ") || "nenhum campo inferido"}. Mapeie cada um para uma coluna/metafield antes de importar.`
    : "Nenhuma entidade de produto detectada; template gerado mesmo assim para conferência.";

  artifacts.push({
    filename: "shopify-products-template.csv",
    contentType: "text/csv",
    description:
      `Template CSV de produtos da Shopify com uma linha de EXEMPLO (apagar antes de importar). ${fieldNote}`,
    content: toCsv(SHOPIFY_PRODUCT_HEADER, [
      [
        "exemplo-produto",
        "Produto de exemplo — apagar",
        "<p>Descrição de exemplo gerada pelo motor de migração.</p>",
        "",
        "",
        "",
        "migracao",
        "FALSE",
        "Title",
        "Default Title",
        "EXEMPLO-001",
        "0",
        "0.00",
        "",
        "",
        "",
        "",
        "draft",
      ],
    ]),
  });

  const redirects = storefrontRoutes(inventory)
    .map((r) => [r.path, mapStorefrontPath(r.path, "shopify")])
    .filter(([from, to]) => from !== to);
  artifacts.push({
    filename: "shopify-redirects.csv",
    contentType: "text/csv",
    description:
      "Mapa de redirects 301 (URL antiga → Shopify). Heurística de partida: revisar um a um antes de publicar.",
    content: toCsv(["Redirect from", "Redirect to"], redirects),
  });

  const homeView = inventory.views.find((v) => /home|index|inicio/i.test(v.name));
  artifacts.push({
    filename: "sections/featured-collection-migracao.liquid",
    contentType: "text/plain",
    description:
      `Esqueleto de seção Liquid derivado da vitrine de origem${homeView ? ` (${homeView.name}, ${homeView.technology})` : ""}. Primeira versão para um dev revisar e estilizar.`,
    content: `{% comment %}
  Seção gerada pelo motor de migração a partir da vitrine de origem.
  Revisar layout, textos e acessibilidade antes de publicar.
{% endcomment %}

<section class="featured-collection-migracao">
  <h2>{{ section.settings.title }}</h2>
  <div class="featured-collection-migracao__grid">
    {% for product in section.settings.collection.products limit: section.settings.limit %}
      <article>
        <a href="{{ product.url }}">
          {% if product.featured_image %}
            {{ product.featured_image | image_url: width: 600 | image_tag: alt: product.title }}
          {% endif %}
          <h3>{{ product.title }}</h3>
          <p>{{ product.price | money }}</p>
        </a>
      </article>
    {% endfor %}
  </div>
</section>

{% schema %}
{
  "name": "Coleção em destaque (migração)",
  "settings": [
    { "type": "text", "id": "title", "label": "Título", "default": "Destaques" },
    { "type": "collection", "id": "collection", "label": "Coleção" },
    { "type": "range", "id": "limit", "label": "Produtos", "min": 2, "max": 12, "step": 1, "default": 4 }
  ],
  "presets": [{ "name": "Coleção em destaque (migração)" }]
}
{% endschema %}
`,
  });

  artifacts.push({
    filename: "shopify-migration-map.json",
    contentType: "application/json",
    description: "Mapa entidade de origem → recurso Shopify, derivado da Store IR.",
    content:
      JSON.stringify(
        {
          target: "shopify",
          entities: inventory.entities.map((e) => ({
            source: e.name,
            kind: e.kind,
            table: e.table ?? null,
            fields: e.fields,
            shopifyResource:
              e.kind === "product"
                ? "Product (+ variants/metafields)"
                : e.kind === "category"
                  ? "Collection"
                  : e.kind === "customer"
                    ? "Customer"
                    : e.kind === "order"
                      ? "Order (histórico)"
                      : e.kind === "coupon"
                        ? "Discount"
                        : e.kind === "page"
                          ? "Page"
                          : e.kind === "cart" || e.kind === "payment"
                            ? "Nativo da Shopify (não migrar código)"
                            : "Decisão manual (metafield/app/descartar)",
          })),
          rules: inventory.rules.map((r) => ({
            kind: r.kind,
            signals: r.signals,
            shopifyHome:
              r.kind === "payment" || r.kind === "stock"
                ? "Nativo (configurar)"
                : r.kind === "tax"
                  ? "Revisão fiscal humana"
                  : "Desconto nativo, Shopify Function ou app",
          })),
        },
        null,
        2,
      ) + "\n",
  });

  return artifacts;
}
