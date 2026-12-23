<?php
namespace App\Models;
use Illuminate\Database\Eloquent\Model;

class CarrinhoItem extends Model
{
    protected $table = 'carrinho_itens';
    protected $fillable = ['sessao', 'produto_id', 'quantidade'];
}
