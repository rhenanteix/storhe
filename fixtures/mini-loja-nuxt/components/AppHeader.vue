<template>
  <header class="topo">
    <NuxtLink class="logo" to="/">Mini Loja</NuxtLink>
    <nav class="menu-principal">
      <NuxtLink to="/produtos">Produtos</NuxtLink>
      <NuxtLink to="/sobre">Sobre nós</NuxtLink>
      <NuxtLink to="/checkout">Finalizar compra</NuxtLink>
    </nav>
    <form class="busca" method="GET" action="/produtos">
      <input type="search" name="q" placeholder="Buscar produtos" />
      <button type="submit">Buscar</button>
    </form>
    <NuxtLink class="carrinho-link" to="/checkout">Carrinho</NuxtLink>
  </header>
</template>
