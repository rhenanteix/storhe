import { Component, OnInit } from "@angular/core";
import { Title, Meta } from "@angular/platform-browser";
import { FormsModule } from "@angular/forms";
import { ProdutosService } from "../../services/produtos.service";

declare const gtag: (...args: unknown[]) => void;

@Component({
  selector: "app-produto-detalhe",
  standalone: true,
  imports: [FormsModule],
  templateUrl: "./produto-detalhe.component.html",
})
export class ProdutoDetalheComponent implements OnInit {
  cep = "";

  constructor(
    private title: Title,
    private meta: Meta,
    private produtosService: ProdutosService,
  ) {}

  ngOnInit(): void {
    this.title.setTitle("Mochila urbana — Mini Loja");
    this.meta.updateTag({
      name: "description",
      content: "Mochila urbana com compartimento para notebook e frete grátis acima de R$ 299.",
    });
    gtag("event", "view_item", { currency: "BRL", value: 149.9 });
    this.produtosService.detalhe("mochila-urbana").subscribe();
  }

  comprar(): void {
    gtag("event", "add_to_cart", { currency: "BRL", value: 149.9 });
  }

  calcularFrete(): void {
    // Fixture: consultaria a tabela de frete pelo CEP informado.
  }
}
