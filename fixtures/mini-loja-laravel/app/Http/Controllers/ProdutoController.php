<?php
namespace App\Http\Controllers;

class ProdutoController
{
    public function index()
    {
        // lista produtos com preco e estoque, filtros por categoria
        return view('produtos.index');
    }

    public function show(string $slug)
    {
        // pagina do produto com variacoes e calculo de frete
        return view('produtos.show');
    }
}
