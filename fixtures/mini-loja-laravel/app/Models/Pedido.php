<?php
namespace App\Models;
use Illuminate\Database\Eloquent\Model;

class Pedido extends Model
{
    protected $fillable = ['cliente_id', 'status', 'total', 'desconto', 'frete'];
    protected $casts = ['total' => 'decimal:2', 'desconto' => 'decimal:2', 'frete' => 'decimal:2'];

    public function cliente()
    {
        return $this->belongsTo(Cliente::class);
    }
}
