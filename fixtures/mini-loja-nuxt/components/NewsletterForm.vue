<script setup lang="ts">
import { ref } from "vue";

const email = ref("");
const assinou = ref(false);

function assinar() {
  if (email.value.includes("@")) assinou.value = true;
}
</script>

<template>
  <section class="newsletter">
    <h2>Receba nossas ofertas</h2>
    <p>Cadastre seu e-mail e ganhe 5% de desconto na primeira compra.</p>
    <form @submit.prevent="assinar">
      <input
        v-model="email"
        type="email"
        name="email"
        required
        placeholder="Seu e-mail"
      />
      <button type="submit">Assinar</button>
    </form>
    <p v-if="assinou">Inscrição confirmada, boas compras!</p>
  </section>
</template>
