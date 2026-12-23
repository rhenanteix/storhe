import { Component } from "@angular/core";
import { FormsModule } from "@angular/forms";

@Component({
  selector: "app-newsletter",
  standalone: true,
  imports: [FormsModule],
  templateUrl: "./newsletter.component.html",
})
export class NewsletterComponent {
  email = "";

  assinar(): void {
    // Fixture: o envio real ficaria num serviço de e-mail.
  }
}
