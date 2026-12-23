<script setup lang="ts">
import { onMounted, ref } from "vue";

useHead({
  title: "Camiseta Mini Loja — Mini Loja",
  meta: [
    {
      name: "description",
      content: "Camiseta Mini Loja em algodão, com frete grátis acima de R$ 299 e troca em até 30 dias.",
    },
  ],
});

const cep = ref("");
const prazo = ref("");

function adicionarAoCarrinho() {
  // Na loja real, adiciona a camiseta ao carrinho.
}

function calcularFrete() {
  prazo.value = cep.value ? "Entrega estimada em 3 a 5 dias úteis." : "";
}

onMounted(() => {
  gtag("event", "view_item", { currency: "BRL", value: 79.9 });
});
</script>

<template>
  <div>
    <section class="galeria">
      <h2>Galeria do produto</h2>
      <p>Foto frontal da camiseta Mini Loja em fundo claro, tamanho M.</p>
    </section>

    <section class="produto-detalhe">
      <h1>Camiseta Mini Loja</h1>
      <p>Camiseta de algodão com estampa exclusiva, caimento regular e gola reforçada.</p>
      <p class="preco">R$ 79,90</p>
      <p>Compras acima de R$ 199 ganham 10% de desconto automaticamente.</p>
      <button type="button" @click="adicionarAoCarrinho">Comprar</button>
    </section>

    <section class="frete">
      <h2>Calcular frete e prazo</h2>
      <form @submit.prevent="calcularFrete">
        <input
          v-model="cep"
          name="cep"
          required
          pattern="[0-9]{5}-?[0-9]{3}"
          placeholder="Seu CEP"
        />
        <button type="submit">Calcular frete</button>
      </form>
      <p v-if="prazo">{{ prazo }}</p>
      <p>Frete grátis em compras acima de R$ 299.</p>
    </section>
  </div>
</template>
