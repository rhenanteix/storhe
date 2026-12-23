import { Injectable } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { Observable } from "rxjs";

// Pagamento via Mercado Pago: a preferência é criada no backend da loja e
// o cliente é redirecionado para o checkout do Mercado Pago.
@Injectable({ providedIn: "root" })
export class PagamentoService {
  constructor(private http: HttpClient) {}

  criarPagamento(): Observable<{ url: string }> {
    return this.http.post<{ url: string }>("/api/pagamentos/mercado-pago", {});
  }
}
