@extends('layouts.app')

@section('title', 'Mini Loja — ofertas da semana')
@section('meta_description', 'Mini Loja: destaques da semana com frete grátis acima de R$ 299.')

@section('content')
  <section class="hero">
    <h1>Ofertas da semana na Mini Loja</h1>
    <p>Produtos selecionados com desconto progressivo: 10% acima de R$ 199.</p>
    <a class="botao" href="/produtos">Ver produtos</a>
  </section>

  <section class="destaques">
    <h2>Destaques</h2>
    <div class="grade-produtos">
      @foreach($destaques as $produto)
        @include('partials.produto-card')
      @endforeach
    </div>
  </section>

  <section class="depoimentos">
    <h2>Quem comprou, aprovou</h2>
    <blockquote>Entrega rápida e produto exatamente como anunciado.</blockquote>
    <blockquote>O programa de pontos já me deu desconto duas vezes.</blockquote>
  </section>

  <section class="faq">
    <h2>Perguntas frequentes</h2>
    <h3>Qual o prazo de entrega?</h3>
    <p>Calculamos o prazo pelo seu CEP na página do produto.</p>
    <h3>Posso trocar meu produto?</h3>
    <p>Sim, em até 30 dias corridos após o recebimento.</p>
  </section>
@endsection
