<script setup lang="ts">
import { ref } from "vue";

useHead({
  title: "Produtos — Mini Loja",
  meta: [
    {
      name: "description",
      content: "Catálogo completo da Mini Loja com frete grátis acima de R$ 299.",
    },
  ],
});

const busca = ref("");
const categoria = ref("");
const ordenar = ref("relevancia");

const { data: produtos } = await useFetch("/api/produtos");
</script>

<template>
  <div>
    <h1>Produtos</h1>

    <section class="filtros">
      <h2>Buscar e filtrar</h2>
      <form @submit.prevent>
        <input
          v-model="busca"
          type="search"
          name="q"
          placeholder="Buscar produtos"
        />
        <select v-model="categoria" name="categoria" aria-label="Filtrar por categoria">
          <option value="">Todas as categorias</option>
          <option value="vestuario">Vestuário</option>
          <option value="casa">Casa</option>
          <option value="acessorios">Acessórios</option>
        </select>
        <select v-model="ordenar" name="ordenar" aria-label="Ordenar produtos">
          <option value="relevancia">Mais relevantes</option>
          <option value="menor-preco">Menor preço</option>
          <option value="maior-preco">Maior preço</option>
        </select>
        <button type="submit">Buscar</button>
      </form>
    </section>

    <section class="grade-produtos">
      <h2>Catálogo</h2>
      <p>Compre acima de R$ 199 e ganhe 10% de desconto no fechamento do pedido.</p>
      <ProductCard
        v-for="produto in produtos"
        :key="produto.slug"
        :nome="produto.nome"
        :preco="produto.preco"
        :slug="produto.slug"
      />
    </section>
  </div>
</template>
