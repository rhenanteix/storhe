import { Component, inject } from "@angular/core";
import { FormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { PagamentoService } from "../../services/pagamento.service";

@Component({
  selector: "app-checkout",
  standalone: true,
  imports: [ReactiveFormsModule],
  templateUrl: "./checkout.component.html",
})
export class CheckoutComponent {
  private formBuilder = inject(FormBuilder);
  private pagamentoService = inject(PagamentoService);

  formulario = this.formBuilder.group({
    nome: ["", Validators.required],
    email: ["", [Validators.required, Validators.email]],
    cep: ["", Validators.required],
    endereco: ["", Validators.required],
    numero: ["", Validators.required],
  });

  finalizarCompra(): void {
    if (this.formulario.invalid) return;
    this.pagamentoService.criarPagamento().subscribe();
  }
}
