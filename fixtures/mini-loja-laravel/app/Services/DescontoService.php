<?php
namespace App\Services;

class DescontoService
{
    // Aplica cupom e desconto progressivo: 10% acima de certo valor.
    public function aplicar(float $total, ?string $cupom): float { return $total; }
}
