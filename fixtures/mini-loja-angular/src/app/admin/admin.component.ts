import { Component } from "@angular/core";

@Component({
  selector: "app-admin",
  standalone: true,
  template: `
    <section class="admin-dashboard">
      <h1>Painel da Mini Loja</h1>
      <p>Resumo de pedidos, produtos e clientes da loja fictícia.</p>
      <p>Pedidos de hoje aguardando separação aparecem nesta tela inicial.</p>
    </section>
  `,
})
export class AdminComponent {}
