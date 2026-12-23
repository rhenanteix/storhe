import { Routes } from "@angular/router";
import { AdminComponent } from "./admin.component";
import { AdminProdutosComponent } from "./admin-produtos.component";

export const ADMIN_ROUTES: Routes = [
  { path: "", component: AdminComponent },
  { path: "produtos", component: AdminProdutosComponent },
];
