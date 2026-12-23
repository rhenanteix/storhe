<?php
use Illuminate\Support\Facades\Route;

Route::get('/', 'HomeController@index');
Route::get('/produtos', 'ProdutoController@index');
Route::get('/produtos/{slug}', 'ProdutoController@show');
Route::get('/categorias/{slug}', 'CategoriaController@show');
Route::get('/carrinho', 'CarrinhoController@index');
Route::post('/carrinho/adicionar', 'CarrinhoController@adicionar');
Route::get('/checkout', 'CheckoutController@index');
Route::post('/checkout/finalizar', 'CheckoutController@finalizar');
Route::get('/minha-conta', 'ContaController@index');
Route::get('/admin', 'AdminController@dashboard');
Route::resource('/admin/produtos', 'AdminProdutoController');
Route::get('/api/produtos', 'ApiProdutoController@index');
