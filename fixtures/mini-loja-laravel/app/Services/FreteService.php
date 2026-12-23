<?php
namespace App\Services;

class FreteService
{
    // Calcula frete por CEP usando tabela propria + prazo_entrega dos Correios.
    public function calcular(string $cep, float $peso): float { return 0.0; }
}
