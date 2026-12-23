<?php
namespace App\Http\Controllers;

class CheckoutController
{
    public function index() { /* tela de checkout propria */ }
    public function finalizar() { /* cria pedido e chama pagamento via pix/boleto */ }
}
