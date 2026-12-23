import { Routes } from "@angular/router";
import { HomeComponent } from "./pages/home/home.component";
import { ProdutosComponent } from "./pages/produtos/produtos.component";
import { ProdutoDetalheComponent } from "./pages/produto-detalhe/produto-detalhe.component";
import { SobreComponent } from "./pages/sobre/sobre.component";
import { CheckoutComponent } from "./pages/checkout/checkout.component";

export const routes: Routes = [
  { path: "", component: HomeComponent, title: "Mini Loja — ofertas da semana" },
  { path: "produtos", component: ProdutosComponent },
  { path: "produtos/:slug", component: ProdutoDetalheComponent },
  { path: "sobre", component: SobreComponent },
  { path: "checkout", component: CheckoutComponent },
  {
    path: "admin",
    loadChildren: () =>
      import("./admin/admin.routes").then((m) => m.ADMIN_ROUTES),
  },
  { path: "**", redirectTo: "" },
];
