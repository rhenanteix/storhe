import type { Inventory, RouteInfo } from "../types";

/** Helpers compartilhados pelos geradores de destino. */

export function csvEscape(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toCsv(header: string[], rows: string[][]): string {
  return [header, ...rows].map((row) => row.map(csvEscape).join(",")).join("\n") + "\n";
}

/**
 * Mapeia uma URL da vitrine antiga para o padrão provável do destino.
 * Heurística de partida: todo redirect gerado precisa de revisão humana
 * antes de ir ao ar (SEO não perdoa chute).
 */
export function mapStorefrontPath(path: string, target: "shopify" | "vtex"): string {
  const segments = path.split("/").filter(Boolean);
  if (segments.length === 0) return "/";
  const [first, ...rest] = segments;
  const head = (first ?? "").toLowerCase();
  const tail = rest.length > 0 ? `/${rest.join("/")}` : "";

  if (target === "shopify") {
    if (/^produtos?$/.test(head)) return rest.length ? `/products${tail}` : "/collections/all";
    if (/^categorias?$/.test(head)) return `/collections${tail}`;
    if (/^paginas?$/.test(head)) return `/pages${tail}`;
    if (/^blog$/.test(head)) return `/blogs/news${tail}`;
    return path;
  }
  // VTEX: URLs de produto/categoria costumam manter o slug; o padrão
  // /slug/p é o mais comum para produto.
  if (/^produtos?$/.test(head)) return rest.length ? `${tail}/p` : "/produtos";
  if (/^categorias?$/.test(head)) return tail || "/";
  return path;
}

export function storefrontRoutes(inventory: Inventory): RouteInfo[] {
  return inventory.routes.filter(
    (r) => r.area === "storefront" && (r.method === "GET" || r.method === "RESOURCE"),
  );
}
