<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <title>@yield('title', 'Mini Loja')</title>
  <meta name="description" content="@yield('meta_description', 'Mini Loja: produtos selecionados com entrega para todo o Brasil.')">
  <link rel="stylesheet" href="/css/app.css">
</head>
<body>
  <header class="topo">
    <a class="logo" href="/">Mini Loja</a>
    <nav class="menu-principal">
      <a href="/produtos">Produtos</a>
      <a href="/categorias/geral">Categorias</a>
      <a href="/sobre">Sobre nós</a>
      <a href="/minha-conta">Minha conta</a>
    </nav>
    <form class="busca" method="GET" action="/busca">
      <input type="search" name="q" placeholder="Buscar produtos">
      <button type="submit">Buscar</button>
    </form>
    <a class="carrinho-link" href="/carrinho">Carrinho</a>
  </header>

  <main>
    @yield('content')
  </main>

  <footer class="rodape">
    <section class="newsletter">
      <h2>Receba nossas ofertas</h2>
      <p>Cadastre seu e-mail e ganhe 5% na primeira compra.</p>
      <form method="POST" action="/newsletter">
        <input type="email" name="email" required placeholder="Seu e-mail">
        <button type="submit">Assinar</button>
      </form>
    </section>
    <nav class="menu-rodape">
      <a href="/sobre">Sobre nós</a>
      <a href="/produtos">Produtos</a>
    </nav>
    <p>© Mini Loja — exemplo fictício para testes de migração.</p>
  </footer>
</body>
</html>
