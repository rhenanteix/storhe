import { Component, OnInit } from "@angular/core";
import { Title, Meta } from "@angular/platform-browser";
import { ProductCardComponent } from "../../components/product-card/product-card.component";
import { ProdutosService } from "../../services/produtos.service";

declare const gtag: (...args: unknown[]) => void;

@Component({
  selector: "app-home",
  standalone: true,
  imports: [ProductCardComponent],
  templateUrl: "./home.component.html",
})
export class HomeComponent implements OnInit {
  constructor(
    private title: Title,
    private meta: Meta,
    private produtosService: ProdutosService,
  ) {}

  ngOnInit(): void {
    this.title.setTitle("Mini Loja — ofertas da semana");
    this.meta.updateTag({
      name: "description",
      content: "Mini Loja: destaques da semana com frete grátis acima de R$ 299.",
    });
    gtag("event", "view_item_list", { item_list_name: "destaques" });
    this.produtosService.listarDestaques().subscribe();
  }
}
