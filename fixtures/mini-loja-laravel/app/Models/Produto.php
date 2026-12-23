<?php
namespace App\Models;
use Illuminate\Database\Eloquent\Model;

class Produto extends Model
{
    protected $table = 'produtos';
    protected $fillable = ['nome', 'slug', 'descricao', 'preco', 'preco_promocional', 'estoque', 'categoria_id', 'imagem'];
}
