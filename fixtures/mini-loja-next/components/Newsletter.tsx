"use client";

import { useState, type FormEvent } from "react";

export default function Newsletter() {
  const [email, setEmail] = useState("");

  function assinar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
  }

  return (
    <section className="newsletter">
      <h2>Receba as ofertas da Mini Loja</h2>
      <p>Assine a newsletter e receba cupons e lançamentos toda semana, sem spam.</p>
      <form onSubmit={assinar} className="newsletter-form">
        <input
          type="email"
          name="email"
          required
          placeholder="Seu melhor e-mail"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <button type="submit">Assinar</button>
      </form>
    </section>
  );
}
