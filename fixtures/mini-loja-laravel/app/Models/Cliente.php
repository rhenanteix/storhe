<?php
namespace App\Models;
use Illuminate\Database\Eloquent\Model;

class Cliente extends Model
{
    protected $fillable = ['nome', 'email', 'documento', 'telefone'];

    public function pedidos()
    {
        return $this->hasMany(Pedido::class);
    }
}
