"use client";

import type { FormEvent } from "react";

declare const gtag: (...args: unknown[]) => void;

export default function CheckoutPage() {
  function finalizar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    gtag("event", "purchase", { currency: "BRL" });
  }

  return (
    <>
      <section className="checkout">
        <h1>Finalizar compra</h1>
        <form onSubmit={finalizar} className="checkout-form">
          <input name="nome" required placeholder="Nome completo" />
          <input type="email" name="email" required placeholder="E-mail para receber o pedido" />
          <input name="endereco" required placeholder="Endereço de entrega" />
          <input name="cidade" required placeholder="Cidade" />
          <select name="pagamento" aria-label="Forma de pagamento">
            <option value="pix">Pix</option>
            <option value="cartao">Cartão de crédito</option>
            <option value="boleto">Boleto</option>
          </select>
          <button type="submit">Comprar agora</button>
        </form>
      </section>
      <aside className="resumo-pedido">
        <h2>Resumo do pedido</h2>
        <p>Frete grátis em pedidos acima de R$ 299, aplicado automaticamente no total.</p>
        <p>Desconto de 10% em pedidos acima de R$ 199, sem precisar de cupom.</p>
      </aside>
    </>
  );
}
