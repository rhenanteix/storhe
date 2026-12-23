import { Component, OnInit } from "@angular/core";
import { Title, Meta } from "@angular/platform-browser";

@Component({
  selector: "app-sobre",
  standalone: true,
  templateUrl: "./sobre.component.html",
})
export class SobreComponent implements OnInit {
  constructor(
    private title: Title,
    private meta: Meta,
  ) {}

  ngOnInit(): void {
    this.title.setTitle("Sobre nós — Mini Loja");
    this.meta.addTag({
      name: "description",
      content: "Conheça a história da Mini Loja, loja fictícia usada nos testes da Sto**rhe**.",
    });
  }
}
