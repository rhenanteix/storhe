<script setup lang="ts">
useHead({
  title: "Mini Loja — ofertas da semana",
  meta: [
    {
      name: "description",
      content: "Mini Loja: destaques da semana com frete grátis acima de R$ 299 e 10% de desconto acima de R$ 199.",
    },
  ],
});

const destaques = [
  { nome: "Camiseta Mini Loja", preco: 79.9, slug: "camiseta-mini-loja" },
  { nome: "Caneca Mini Loja", preco: 49.9, slug: "caneca-mini-loja" },
  { nome: "Mochila Mini Loja", preco: 249.9, slug: "mochila-mini-loja" },
];
</script>

<template>
  <div>
    <HeroSection />

    <section class="destaques">
      <h2>Destaques</h2>
      <p>Os produtos mais vendidos da semana, com preço fechado e sem surpresa no carrinho.</p>
      <div class="grade-produtos">
        <ProductCard
          v-for="produto in destaques"
          :key="produto.slug"
          :nome="produto.nome"
          :preco="produto.preco"
          :slug="produto.slug"
        />
      </div>
    </section>

    <section class="depoimentos">
      <h2>Quem comprou, aprovou</h2>
      <blockquote>Entrega rápida e produto exatamente como anunciado.</blockquote>
      <blockquote>O programa de pontos já me deu desconto duas vezes.</blockquote>
    </section>

    <section class="faq">
      <h2>Perguntas frequentes</h2>
      <h3>Qual o prazo de entrega?</h3>
      <p>Calculamos o prazo pelo seu CEP na página do produto.</p>
      <h3>Posso trocar meu produto?</h3>
      <p>Sim, em até 30 dias corridos após o recebimento.</p>
    </section>
  </div>
</template>
