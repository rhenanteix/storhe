import Link from "next/link";

export default function Header() {
  return (
    <header className="topo">
      <Link href="/" className="logo">
        Mini Loja
      </Link>
      <nav className="menu">
        <Link href="/produtos">Produtos</Link>
        <Link href="/sobre">Sobre nós</Link>
        <Link href="/checkout">Carrinho</Link>
      </nav>
      <form action="/produtos" method="GET" className="busca">
        <input type="search" name="q" placeholder="Buscar produtos" aria-label="Buscar produtos" />
        <button type="submit">Buscar</button>
      </form>
      <p>Frete grátis em pedidos acima de R$ 299 para todo o Brasil.</p>
    </header>
  );
}
