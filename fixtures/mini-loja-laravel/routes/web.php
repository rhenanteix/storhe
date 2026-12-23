<?php
use Illuminate\Support\Facades\Route;

Route::get('/', 'HomeController@index')->name('home');
Route::get('/produtos', 'ProdutoController@index')->name('produtos.index');
Route::get('/produtos/{slug}', 'ProdutoController@show')->name('produtos.show');
Route::get('/categorias/{slug}', 'CategoriaController@show')->name('categorias.show');
Route::get('/sobre', 'PaginaController@sobre')->name('paginas.sobre');
Route::get('/busca', 'BuscaController@index')->name('busca');
Route::post('/newsletter', 'NewsletterController@assinar')->name('newsletter.assinar');
Route::get('/carrinho', 'CarrinhoController@index')->name('carrinho');
Route::post('/carrinho/adicionar', 'CarrinhoController@adicionar')->name('carrinho.adicionar');
Route::get('/checkout', 'CheckoutController@index')->name('checkout');
Route::post('/checkout/finalizar', 'CheckoutController@finalizar')->name('checkout.finalizar');
Route::get('/minha-conta', 'ContaController@index')->name('conta');
Route::get('/admin', 'AdminController@dashboard')->name('admin');
Route::resource('/admin/produtos', 'AdminProdutoController');
Route::get('/api/produtos', 'ApiProdutoController@index')->name('api.produtos');
