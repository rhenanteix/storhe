import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Sobre a Mini Loja",
  description: "Conheça a história da Mini Loja e como atendemos nossos clientes.",
};

export default function SobrePage() {
  return (
    <section className="institucional">
      <h1>Sobre a Mini Loja</h1>
      <p>A Mini Loja nasceu para vender produtos do dia a dia com preço justo e entrega rápida.</p>
      <p>Atendemos todo o Brasil com frete grátis acima de R$ 299 e troca em até 30 dias.</p>
      <h2>Como trabalhamos</h2>
      <p>Selecionamos cada produto à mão e respondemos clientes em até um dia útil.</p>
    </section>
  );
}
