<script setup lang="ts">
import { ref } from "vue";

useHead({
  title: "Finalizar compra — Mini Loja",
});

const nome = ref("");
const email = ref("");
const cep = ref("");
const endereco = ref("");
const pagamento = ref("pix");
const erro = ref("");

function finalizarPedido() {
  if (!nome.value.trim()) {
    erro.value = "Informe seu nome para continuar.";
    return;
  }
  if (!email.value.includes("@")) {
    erro.value = "Informe um e-mail válido para receber a confirmação.";
    return;
  }
  if (!cep.value || !endereco.value) {
    erro.value = "Informe CEP e endereço de entrega.";
    return;
  }
  erro.value = "";
}
</script>

<template>
  <div>
    <h1>Finalizar compra</h1>

    <section class="checkout">
      <h2>Dados de entrega e pagamento</h2>
      <p>Frete grátis em compras acima de R$ 299; 10% de desconto acima de R$ 199.</p>
      <form @submit.prevent="finalizarPedido">
        <label>
          Nome completo
          <input v-model="nome" name="nome" required placeholder="Seu nome" />
        </label>
        <label>
          E-mail
          <input
            v-model="email"
            type="email"
            name="email"
            required
            placeholder="Seu e-mail"
          />
        </label>
        <label>
          CEP
          <input
            v-model="cep"
            name="cep"
            required
            pattern="[0-9]{5}-?[0-9]{3}"
            placeholder="Seu CEP"
          />
        </label>
        <label>
          Endereço
          <input
            v-model="endereco"
            name="endereco"
            required
            placeholder="Rua, número e bairro"
          />
        </label>
        <label>
          Forma de pagamento
          <select v-model="pagamento" name="pagamento">
            <option value="pix">Pix</option>
            <option value="cartao">Cartão de crédito</option>
            <option value="boleto">Boleto</option>
          </select>
        </label>
        <p v-if="erro">{{ erro }}</p>
        <button type="submit">Finalizar pedido</button>
      </form>
    </section>
  </div>
</template>
