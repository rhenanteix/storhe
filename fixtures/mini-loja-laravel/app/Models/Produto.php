<?php
namespace App\Models;
use Illuminate\Database\Eloquent\Model;

class Produto extends Model
{
    protected $table = 'produtos';
    protected $fillable = ['nome', 'slug', 'descricao', 'preco', 'preco_promocional', 'estoque', 'categoria_id', 'imagem'];
    protected $casts = ['preco' => 'decimal:2', 'preco_promocional' => 'decimal:2', 'estoque' => 'integer'];

    public function categoria()
    {
        return $this->belongsTo(Categoria::class);
    }
}
