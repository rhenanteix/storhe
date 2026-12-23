"use client";

import Link from "next/link";

export interface ProdutoResumo {
  slug: string;
  nome: string;
  descricao: string;
  preco: number;
}

export default function ProductCard({ produto }: { produto: ProdutoResumo }) {
  function comprar() {
    // Adiciona o produto ao carrinho da Mini Loja.
  }

  return (
    <article className="produto-card">
      <h3>
        <Link href={`/produtos/${produto.slug}`}>{produto.nome}</Link>
      </h3>
      <p>{produto.descricao}</p>
      <p className="preco">R$ {produto.preco.toFixed(2).replace(".", ",")}</p>
      <button type="button" onClick={comprar}>Comprar</button>
    </article>
  );
}
