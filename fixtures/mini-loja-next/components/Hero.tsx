import Link from "next/link";

export default function Hero() {
  return (
    <section className="hero">
      <h1>Ofertas da semana na Mini Loja</h1>
      <p>Produtos selecionados com desconto progressivo: 10% acima de R$ 199.</p>
      <p>Frete grátis em pedidos acima de R$ 299, sem cupom e sem letra miúda.</p>
      <Link href="/produtos" className="botao">
        Ver produtos
      </Link>
    </section>
  );
}
