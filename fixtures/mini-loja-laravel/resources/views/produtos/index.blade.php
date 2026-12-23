@extends('layouts.app')

@section('title', 'Produtos — Mini Loja')
@section('meta_description', 'Catálogo completo da Mini Loja com filtros por categoria e preço.')

@section('content')
  <h1>Produtos</h1>

  <aside class="filtros">
    <form method="GET" action="/produtos">
      <label>Categoria
        <select name="categoria">
          <option value="">Todas</option>
          <option value="geral">Geral</option>
        </select>
      </label>
      <label>Ordenar por
        <select name="ordenar">
          <option value="relevancia">Relevância</option>
          <option value="menor-preco">Menor preço</option>
          <option value="maior-preco">Maior preço</option>
        </select>
      </label>
      <label><input type="checkbox" name="em_estoque" value="1"> Somente em estoque</label>
      <button type="submit">Filtrar</button>
    </form>
  </aside>

  <section class="grade-produtos">
    @foreach($produtos as $produto)
      @include('partials.produto-card')
    @endforeach
  </section>
@endsection
