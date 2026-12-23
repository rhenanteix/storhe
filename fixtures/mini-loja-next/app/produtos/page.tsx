import type { Metadata } from "next";
import ProductCard, { type ProdutoResumo } from "@/components/ProductCard";

export const metadata: Metadata = {
  title: "Produtos — Mini Loja",
  description: "Catálogo completo da Mini Loja com filtros por categoria e preço.",
};

async function buscarProdutos(): Promise<ProdutoResumo[]> {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "";
  const resposta = await fetch(`${apiUrl}/api/produtos`);
  if (!resposta.ok) return [];
  return (await resposta.json()) as ProdutoResumo[];
}

export default async function ProdutosPage() {
  const produtos = await buscarProdutos();

  return (
    <>
      <h1>Produtos</h1>
      <aside className="filtros">
        <h2>Filtrar produtos</h2>
        <form action="/produtos" method="GET">
          <input type="search" name="busca" placeholder="Buscar no catálogo" />
          <select name="categoria" aria-label="Categoria">
            <option value="">Todas as categorias</option>
            <option value="casa">Casa e cozinha</option>
            <option value="beleza">Beleza e cuidado</option>
          </select>
          <select name="ordenar" aria-label="Ordenar por">
            <option value="relevancia">Mais relevantes</option>
            <option value="menor-preco">Menor preço</option>
            <option value="maior-preco">Maior preço</option>
          </select>
          <button type="submit">Aplicar filtros</button>
        </form>
      </aside>
      <section className="grade-produtos">
        <h2>Catálogo completo</h2>
        <p>Frete grátis acima de R$ 299 e 10% de desconto acima de R$ 199.</p>
        <div className="grade">
          {produtos.map((produto) => (
            <ProductCard key={produto.slug} produto={produto} />
          ))}
        </div>
      </section>
    </>
  );
}
