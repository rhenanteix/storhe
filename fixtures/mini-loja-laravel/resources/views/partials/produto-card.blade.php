<article class="produto-card">
  <a href="/produtos/{{ $produto->slug }}">
    <img src="{{ $produto->imagem }}" alt="{{ $produto->nome }}">
    <h3>{{ $produto->nome }}</h3>
    <p class="preco">R$ {{ $produto->preco }}</p>
  </a>
  <form method="POST" action="/carrinho/adicionar">
    <input type="hidden" name="produto_id" value="{{ $produto->id }}">
    <button type="submit">Adicionar ao carrinho</button>
  </form>
</article>
