import { Injectable } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { Observable } from "rxjs";

export interface Produto {
  slug: string;
  nome: string;
  preco: number;
}

@Injectable({ providedIn: "root" })
export class ProdutosService {
  constructor(private http: HttpClient) {}

  listar(): Observable<Produto[]> {
    return this.http.get<Produto[]>("/api/produtos");
  }

  listarDestaques(): Observable<Produto[]> {
    return this.http.get<Produto[]>("/api/produtos/destaques");
  }

  detalhe(slug: string): Observable<Produto> {
    return this.http.get<Produto>(`/api/produtos/${slug}`);
  }
}
