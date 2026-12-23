<?php
namespace App\Services;

class PagamentoMercadoPagoService
{
    // Integracao de pagamento (pix, boleto, cartao) com o gateway.
    public function cobrar(float $valor): bool { return true; }
}
