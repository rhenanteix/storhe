import { Component, Input } from "@angular/core";
import { RouterLink } from "@angular/router";

@Component({
  selector: "app-product-card",
  standalone: true,
  imports: [RouterLink],
  templateUrl: "./product-card.component.html",
})
export class ProductCardComponent {
  @Input() nome = "Produto em destaque";
  @Input() preco = "R$ 149,90";

  comprar(): void {
    // Fixture: adicionaria o produto ao carrinho.
  }
}
