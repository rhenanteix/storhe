import type { Metadata } from "next";
import Hero from "@/components/Hero";
import ProductCard, { type ProdutoResumo } from "@/components/ProductCard";

export const metadata: Metadata = {
  title: "Mini Loja — ofertas da semana",
  description: "Mini Loja: destaques da semana com frete grátis acima de R$ 299.",
};

async function buscarDestaques(): Promise<ProdutoResumo[]> {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "";
  const resposta = await fetch(`${apiUrl}/api/produtos?destaques=1`);
  if (!resposta.ok) return [];
  return (await resposta.json()) as ProdutoResumo[];
}

export default async function HomePage() {
  const destaques = await buscarDestaques();

  return (
    <>
      <Hero />
      <section className="destaques">
        <h2>Destaques</h2>
        <p>Os produtos mais vendidos da semana, com desconto de 10% acima de R$ 199.</p>
        <div className="grade-produtos">
          {destaques.map((produto) => (
            <ProductCard key={produto.slug} produto={produto} />
          ))}
        </div>
      </section>
      <section className="depoimentos">
        <h2>Quem comprou, aprovou</h2>
        <blockquote>Entrega rápida e produto exatamente como anunciado.</blockquote>
        <blockquote>O programa de pontos já me deu desconto duas vezes.</blockquote>
      </section>
      <section className="faq">
        <h2>Perguntas frequentes</h2>
        <h3>Qual o prazo de entrega?</h3>
        <p>Calculamos o prazo pelo seu CEP na página do produto.</p>
        <h3>Posso trocar meu produto?</h3>
        <p>Sim, em até 30 dias corridos após o recebimento.</p>
      </section>
    </>
  );
}
