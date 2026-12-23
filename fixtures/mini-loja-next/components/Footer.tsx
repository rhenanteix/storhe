import Link from "next/link";
import Newsletter from "./Newsletter";

export default function Footer() {
  return (
    <footer className="rodape">
      <Newsletter />
      <nav className="rodape-links">
        <Link href="/sobre">Sobre a Mini Loja</Link>
        <Link href="/produtos">Catálogo completo</Link>
        <Link href="/checkout">Finalizar pedido</Link>
      </nav>
      <p>Atendimento de segunda a sexta, das 9h às 18h, pelo e-mail contato@miniloja.example.</p>
      <p>Troca grátis em até 30 dias corridos após o recebimento do produto.</p>
    </footer>
  );
}
