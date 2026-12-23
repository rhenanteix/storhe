<script setup lang="ts">
defineProps<{
  nome: string;
  preco: number;
  slug: string;
}>();

function comprar() {
  // Na loja real, adiciona o produto ao carrinho.
}
</script>

<template>
  <article class="product-card">
    <h3>{{ nome }}</h3>
    <p>Produto selecionado da Mini Loja, com troca garantida em até 30 dias.</p>
    <p class="preco">R$ {{ preco.toFixed(2) }}</p>
    <NuxtLink :to="`/produtos/${slug}`">Ver detalhes</NuxtLink>
    <button type="button" @click="comprar">Comprar</button>
  </article>
</template>

<style scoped>
.product-card {
  --raio-card: 16px;
  border-radius: var(--raio-card);
  padding: 16px;
}
</style>
