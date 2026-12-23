@extends('layouts.app')

@section('title', 'Produto — Mini Loja')

@section('content')
  <article class="produto-detalhe">
    <h1>{{ $produto->nome }}</h1>
    <img src="{{ $produto->imagem }}" alt="{{ $produto->nome }}">
    <p class="descricao">{{ $produto->descricao }}</p>
    <p class="preco">R$ {{ $produto->preco }}</p>
    <p class="estoque">Em estoque: {{ $produto->estoque }}</p>

    <form method="POST" action="/carrinho/adicionar" class="comprar">
      <input type="hidden" name="produto_id" value="{{ $produto->id }}">
      <label>Tamanho
        <select name="variacao">
          <option value="p">P</option>
          <option value="m">M</option>
          <option value="g">G</option>
        </select>
      </label>
      <label>Quantidade
        <input type="number" name="quantidade" value="1" min="1">
      </label>
      <button type="submit">Comprar agora</button>
    </form>

    <section class="calcular-frete">
      <h2>Calcular frete e prazo</h2>
      <form method="GET" action="/produtos/{{ $produto->slug }}">
        <input type="text" name="cep" placeholder="Seu CEP" required>
        <button type="submit">Calcular</button>
      </form>
      <p>Frete grátis em compras acima de R$ 299.</p>
    </section>
  </article>
@endsection
