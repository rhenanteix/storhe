<script setup lang="ts">
definePageMeta({
  title: "Sobre nós — Mini Loja",
});

useHead({
  meta: [
    {
      name: "description",
      content: "Conheça a Mini Loja: produtos selecionados, preço justo e atendimento humano.",
    },
  ],
});
</script>

<template>
  <div>
    <section class="institucional">
      <h1>Sobre a Mini Loja</h1>
      <p>
        A Mini Loja nasceu para vender produtos selecionados com preço justo,
        sem letra miúda: o desconto aparece no carrinho e o frete é calculado
        antes de fechar o pedido.
      </p>
      <p>
        Atendemos todo o Brasil com frete grátis acima de R$ 299 e troca
        garantida em até 30 dias corridos após o recebimento.
      </p>
    </section>

    <section class="valores">
      <h2>Nossos valores</h2>
      <ul>
        <li>Preço fechado, sem surpresa no fechamento da compra.</li>
        <li>Atendimento humano em horário comercial, de segunda a sexta.</li>
        <li>Produto exatamente como anunciado na página.</li>
      </ul>
    </section>
  </div>
</template>
