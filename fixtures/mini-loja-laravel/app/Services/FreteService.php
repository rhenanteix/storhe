<?php
namespace App\Services;

class FreteService
{
    // Frete gratis acima de R$ 299; abaixo disso, tabela propria por CEP
    // e peso, com prazo_entrega consultado nos Correios.
    public function calcular(string $cep, float $peso, float $subtotal): float
    {
        if ($subtotal >= 299) {
            return 0.0;
        }
        return 19.90 + ($peso * 2.5);
    }
}
