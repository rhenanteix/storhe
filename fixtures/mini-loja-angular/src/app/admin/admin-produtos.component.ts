import { Component } from "@angular/core";

@Component({
  selector: "app-admin-produtos",
  standalone: true,
  template: `
    <section class="admin-produtos">
      <h1>Produtos no painel</h1>
      <p>Lista interna de produtos cadastrados, preços e estoque da Mini Loja.</p>
    </section>
  `,
})
export class AdminProdutosComponent {}
