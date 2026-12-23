import { Component, OnInit } from "@angular/core";
import { Title, Meta } from "@angular/platform-browser";
import { ProductCardComponent } from "../../components/product-card/product-card.component";
import { ProdutosService } from "../../services/produtos.service";

@Component({
  selector: "app-produtos",
  standalone: true,
  imports: [ProductCardComponent],
  templateUrl: "./produtos.component.html",
})
export class ProdutosComponent implements OnInit {
  constructor(
    private title: Title,
    private meta: Meta,
    private produtosService: ProdutosService,
  ) {}

  ngOnInit(): void {
    this.title.setTitle("Produtos — Mini Loja");
    this.meta.updateTag({
      name: "description",
      content: "Catálogo completo da Mini Loja com filtros por categoria e preço.",
    });
    this.produtosService.listar().subscribe();
  }
}
