<?php
namespace App\Services;

class DescontoService
{
    // Desconto progressivo: 10% quando o subtotal atinge R$ 199.
    // Cupom soma desconto_percentual do cupom sobre o total.
    public function aplicar(float $subtotal, ?string $cupom): float
    {
        $desconto = 0.0;
        if ($subtotal >= 199) {
            $desconto += $subtotal * 0.10;
        }
        if ($cupom !== null) {
            $desconto += $subtotal * 0.05;
        }
        return $subtotal - $desconto;
    }
}
