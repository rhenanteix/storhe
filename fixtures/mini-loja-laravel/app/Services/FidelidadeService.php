<?php
namespace App\Services;

class FidelidadeService
{
    // Programa de fidelidade: 1 ponto a cada R$ 10 em compras e
    // cashback de 5% do total em pontos para a proxima compra.
    public function pontos(float $total): int
    {
        return (int) floor($total / 10);
    }

    public function cashback(float $total): float
    {
        return $total * 0.05;
    }
}
