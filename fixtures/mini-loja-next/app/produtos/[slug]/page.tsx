import type { Metadata } from "next";
import Script from "next/script";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Produto em destaque — Mini Loja",
    description: "Detalhes, preço e prazo de entrega do produto na Mini Loja.",
  };
}

async function buscarProduto(slug: string) {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "";
  const resposta = await fetch(`${apiUrl}/api/produtos/${slug}`);
  if (!resposta.ok) return null;
  return (await resposta.json()) as { nome: string; descricao: string; preco: number };
}

export default async function ProdutoPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const produto = await buscarProduto(slug);

  return (
    <article className="produto-detalhe">
      <Script id="analytics-produto" strategy="afterInteractive">
        {`gtag('event', 'view_item', { item_id: '${slug}' });`}
      </Script>
      <section className="galeria">
        <h2>Fotos do produto</h2>
        <p>Veja o produto em uso, com fotos reais de clientes da Mini Loja.</p>
      </section>
      <section className="preco">
        <h1>{produto?.nome ?? "Produto em destaque"}</h1>
        <p>{produto?.descricao ?? "Produto selecionado pela equipe da Mini Loja."}</p>
        <p className="valor">R$ {(produto?.preco ?? 0).toFixed(2).replace(".", ",")}</p>
        <p>10% de desconto em pedidos acima de R$ 199 e frete grátis acima de R$ 299.</p>
        <button type="button">Comprar</button>
        <form action="/frete" method="GET" className="calcular-frete">
          <label htmlFor="cep">Calcular frete e prazo</label>
          <input id="cep" name="cep" placeholder="Digite seu CEP" inputMode="numeric" />
          <button type="submit">Calcular</button>
        </form>
      </section>
      <section className="detalhes-produto">
        <h2>Descrição completa</h2>
        <p>Material resistente, garantia de um ano e troca grátis em até 30 dias corridos.</p>
      </section>
    </article>
  );
}
