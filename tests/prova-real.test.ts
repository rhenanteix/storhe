import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { runFastStoreSlice } from "../src/faststore-slice";
import { VtexHttpTransport, vtexConfigFromEnv } from "../src/importers/vtex";
import { scanProject } from "../src/scanner";

/**
 * Padrões que só loja real expõe (prova em Bagisto e vercel/commerce,
 * docs/prova-real.md). Trechos sintéticos mínimos derivados do padrão —
 * nenhum código de terceiros copiado.
 */

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "storhe-prova-"));
  for (const [path, content] of Object.entries(files)) {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

test("prova real: Laravel modular — rotas em pacote, grupos aninhados, views namespaced", () => {
  const dir = project({
    "composer.json": JSON.stringify({
      require: { "laravel/framework": "^11.0", "symfony/http-client": "^7.0" },
    }),
    "packages/Loja/Shop/src/Providers/ShopServiceProvider.php": `<?php
namespace Loja\\Shop\\Providers;
class ShopServiceProvider {
  public function boot() {
    $this->loadViewsFrom(__DIR__.'/../Resources/views', 'shop');
  }
}`,
    "packages/Loja/Shop/src/Routes/store-front-routes.php": `<?php
use Illuminate\\Support\\Facades\\Route;
Route::get('', 'HomeController@index')->name('shop.home.index');
Route::prefix('withdraw')->middleware([CacheMiddleware::class])->group(function () {
    Route::controller(WithdrawalController::class)->group(function () {
        Route::get('/', 'lookup')->name('shop.withdraw.lookup');
    });
});
Route::group(['prefix' => 'customer', 'as' => 'shop.customers.'], function () {
    Route::get('login', 'SessionController@create')->name('login');
});
Route::fallback(ProxyController::class.'@index');`,
    "packages/Loja/Admin/src/Routes/web/reporting-routes.php": `<?php
use Illuminate\\Support\\Facades\\Route;
Route::prefix('reporting')->group(function (): void {
    Route::controller(SaleController::class)->prefix('sales')->group(function (): void {
        Route::get('', 'index')->name('admin.reporting.sales.index');
    });
});`,
    "packages/Loja/Shop/src/Http/Controllers/HomeController.php": `<?php
namespace Loja\\Shop\\Http\\Controllers;
class HomeController {
  public function index() { return view('shop::home.index'); }
}`,
    "packages/Loja/Shop/src/Http/Controllers/API/ProductController.php": `<?php
namespace Loja\\Shop\\Http\\Controllers\\API;
class ProductController {
  public function index() { return response()->json([]); }
}`,
    "packages/Loja/Shop/src/Resources/views/home/index.blade.php": `<x-shop::layouts>
  <section class="hero"><h1>Loja</h1><x-shop::products.card /></section>
  <x-shop::form><x-shop::form.control-group><x-shop::form.error /></x-shop::form.control-group></x-shop::form>
</x-shop::layouts>`,
    "packages/Loja/Shop/src/Resources/views/home/contact-us.blade.php":
      "<section><h1>Fale conosco</h1></section>",
    "packages/Loja/Admin/src/Resources/views/sales/orders/create/cart-items.blade.php":
      "<section>Itens</section>",
    "packages/Loja/Admin/src/Resources/views/sales/orders/create/cart/items.blade.php":
      "<section>Itens 2</section>",
  });
  try {
    const { storeIr, validation } = runFastStoreSlice(dir);
    assert.deepEqual(validation.errors, []);
    // symfony/http-client sozinho não é framework Symfony.
    assert.deepEqual(storeIr.source.frameworks, ["Laravel"]);

    const uris = storeIr.backend.routes.map((r) => `${r.method} ${r.uri}`);
    assert.ok(uris.includes("GET /"), uris.join(", "));
    assert.ok(uris.includes("GET /withdraw"), "prefixo no início da cadeia");
    assert.ok(uris.includes("GET /customer/login"), "grupo em array com prefix/as");
    assert.ok(
      uris.includes("GET /{admin_url}/reporting/sales"),
      "grupos aninhados + prefixo admin dinâmico sem inventar valor",
    );
    const fallback = storeIr.backend.routes.find((r) => r.method === "ANY");
    assert.equal(fallback?.controller, "ProxyController");

    // Controller em subpasta entra como code unit.
    assert.ok(
      storeIr.backend.codeUnits.some((u) => u.name === "ProductController"),
      "controller aninhado",
    );

    const home = storeIr.presentation.pages.find((p) => p.view === "shop::home.index");
    assert.equal(home?.type, "home");
    assert.equal(home?.url, "/");
    const names = storeIr.presentation.sections
      .filter((s) => s.pageId === home?.id)
      .map((s) => s.name);
    assert.ok(names.includes("card"), `componente namespaced: ${names.join(",")}`);
    assert.ok(!names.includes("shop"), "namespace não vira seção");
    assert.ok(!names.includes("error"), "folha de formulário não é seção");
    assert.ok(!names.includes("layouts"), "moldura não é seção");

    const contact = storeIr.presentation.pages.find((p) => p.view === "shop::home.contact-us");
    assert.notEqual(contact?.type, "account", "contact-us não é conta");

    const pageIds = storeIr.presentation.pages.map((p) => p.id);
    assert.equal(new Set(pageIds).size, pageIds.length, "IDs de página únicos");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("prova real: models homônimos, migrations maiúsculas, regras de pacote sem ruído", () => {
  const dir = project({
    "composer.json": JSON.stringify({ require: { "laravel/framework": "^11.0" } }),
    "packages/Loja/Category/src/Models/Category.php": `<?php
namespace Loja\\Category\\Models;
class Category { protected $table = 'categories'; }`,
    "packages/Loja/Admin/src/Models/Category.php": `<?php
namespace Loja\\Admin\\Models;
class Category { protected $table = 'categories'; }`,
    "packages/Loja/Category/src/Database/Migrations/2024_01_01_create_categories.php": `<?php
Schema::create('categories', function ($table) { $table->id(); $table->string('name'); });`,
    "packages/Loja/Category/src/Database/Migrations/2024_02_01_add_slug.php": `<?php
Schema::create('categories', function ($table) { $table->string('slug'); });`,
    "packages/Loja/CartRule/src/Helpers/CartRule.php": `<?php
namespace Loja\\CartRule\\Helpers;
class CartRule {
  public function process($cart) {
    $types = ['by_percent', 'by_fixed', 'cart_fixed', 'buy_x_get_y'];
    if ($cart->coupon_code) { $discount = 10; }
    if ($rule->free_shipping) { $shipping = 0; }
  }
}`,
    "packages/Loja/Admin/tests/Feature/CartRuleTest.php": `<?php
class CartRuleTest { public function test() { $t = ['by_percent','by_fixed']; $discount = 1; } }`,
    "packages/Loja/Admin/src/Helpers/Reporting.php": `<?php
namespace Loja\\Admin\\Helpers;
class Reporting { public function sales() { return $order->coupon_code; $discount = 0; } }`,
    "packages/Loja/Shipping/src/Carriers/Free.php": `<?php
namespace Loja\\Shipping\\Carriers;
class Free { protected $code = 'free'; public function calculate() { return 0; } }`,
    "packages/Loja/Shipping/src/Carriers/FlatRate.php": `<?php
namespace Loja\\Shipping\\Carriers;
class FlatRate { protected $code = 'flatrate'; public function calculate() { return 10; } }`,
    "packages/Loja/Payment/src/Config/payment-methods.php": `<?php
return [
  'dinheiro' => ['code' => 'cashondelivery'],
  'transferencia' => ['code' => 'moneytransfer'],
];`,
    "packages/Loja/Product/src/Helpers/Price.php": `<?php
namespace Loja\\Product\\Helpers;
class Price { public function get($p) { return $p->special_price_from && $p->special_price_to; } }`,
  });
  try {
    const { storeIr } = runFastStoreSlice(dir);
    const categories = storeIr.backend.models.filter((m) => m.name === "Category");
    assert.equal(categories.length, 2);
    assert.equal(new Set(categories.map((m) => m.id)).size, 2, "IDs desambiguados");
    const table = storeIr.backend.tables.filter((t) => t.name === "categories");
    assert.equal(table.length, 1, "mesma tabela funde, não duplica");
    assert.ok(table[0]?.columns.some((c) => c.name === "slug"));

    const ruleIds = storeIr.rules.map((r) => r.id);
    assert.ok(ruleIds.includes("rule:promotion-action-types"));
    const promo = storeIr.rules.find((r) => r.id === "rule:promotion-action-types");
    assert.ok(
      promo?.evidence[0]?.file.includes("CartRule/src/Helpers"),
      "evidência no helper, não no teste",
    );
    assert.ok(ruleIds.includes("rule:free-shipping-cart-rule"));
    assert.ok(ruleIds.includes("rule:shipping-free-carrier"));
    assert.ok(ruleIds.includes("rule:shipping-flat-rate"));
    assert.ok(ruleIds.includes("rule:special-price-window"));
    const payment = storeIr.rules.find((r) => r.id === "rule:payment-methods-config");
    assert.ok(payment?.title.includes("cashondelivery"));
    assert.ok(payment?.title.includes("moneytransfer"));
    assert.ok(
      !storeIr.rules.some((r) => r.evidence[0]?.file.includes("Reporting")),
      "relatório não vira regra",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("prova real: scanner prioriza relevância e conta ignorados por motivo", () => {
  const dir = project({
    "composer.json": "{}",
    "routes/web.php": "<?php Route::get('/', 'HomeController@index');",
    "lang/pt-BR/messages.php": "<?php return [];",
    ".env": "SEGREDO=nao-ler",
    "foto.png": "binario",
    "vendor/pacote/x.php": "<?php class X {}",
  });
  try {
    const scan = scanProject(dir);
    assert.ok(scan.files.some((f) => f.path === "routes/web.php"));
    assert.ok(!scan.files.some((f) => f.path === ".env"), ".env nunca é lido");
    assert.equal(scan.skippedByReason["env"], 1);
    assert.ok((scan.skippedByReason["pasta-ignorada"] ?? 0) >= 1);
    assert.ok((scan.skippedByReason["extensao"] ?? 0) >= 1);
    assert.ok(scan.files.some((f) => f.path.includes("lang/")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("prova real: Next headless — folha de UI fora, Shopify detectada, fonte do layout", () => {
  const dir = project({
    "package.json": JSON.stringify({ dependencies: { next: "15.0.0", react: "19.0.0" } }),
    "app/layout.tsx": `import { GeistSans } from "geist/font/sans";
import { Navbar } from "../components/navbar";
export default function RootLayout({ children }) {
  return <html><body className={GeistSans.className}><Navbar />{children}</body></html>;
}`,
    "app/page.tsx": `import { Hero } from "../components/hero";
import { Carousel } from "../components/carousel";
import { Bars3Icon } from "../components/icons";
import { Price } from "../components/price";
export default function Home() {
  return <main><Hero /><Carousel /><Bars3Icon /><Price /></main>;
}`,
    "app/search/[collection]/page.tsx": `import { Grid } from "../../../components/grid";
import { VariantSelector } from "../../../components/variant-selector";
export default function Search() {
  return <main><Grid /><VariantSelector /></main>;
}`,
    "components/navbar.tsx": `export function Navbar() { return <nav>Loja</nav>; }`,
    "components/hero.tsx": `export function Hero() { return <section><h1>Oi</h1></section>; }`,
    "components/carousel.tsx": `export function Carousel() { return <section>Slides</section>; }`,
    "components/icons.tsx": `export function Bars3Icon() { return <svg />; }`,
    "components/price.tsx": `export function Price() { return <span>R$ 1</span>; }`,
    "components/grid.tsx": `export function Grid() { return <section>Grade</section>; }`,
    "components/variant-selector.tsx": `export function VariantSelector() {
  return <form><button>Azul</button></form>;
}`,
    "lib/shopify/index.ts": `const domain = process.env.SHOPIFY_STORE_DOMAIN;
const token = process.env.SHOPIFY_STOREFRONT_ACCESS_TOKEN;
export async function shopifyFetch() {
  return fetch("https://loja.myshopify.com/api/graphql.json", {
    headers: { "X-Shopify-Storefront-Access-Token": token },
  });
}`,
  });
  try {
    const { storeIr } = runFastStoreSlice(dir);
    const names = storeIr.presentation.sections.map((s) => s.name);
    assert.ok(!names.includes("bars3-icon"), "ícone não é seção");
    assert.ok(!names.includes("price"), "folha de preço não é seção");
    assert.ok(names.includes("carousel"));
    assert.equal(storeIr.presentation.tokens.fonts["principal"], "Geist Sans");
    const shopify = storeIr.backend.integrations.find((i) => i.name.includes("Shopify"));
    assert.ok(shopify, "plataforma de origem detectada");
    assert.ok(shopify?.configKeys.includes("SHOPIFY_STORE_DOMAIN"));
    assert.ok(
      !storeIr.questions.some((q) => q.id.includes("collection")),
      "coleção em /search é reconhecível, sem pergunta",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("prova real: payloads VTEX conferidos contra a documentação oficial", async () => {
  const calls: Array<{ url: string; method: string; body: Record<string, unknown>; headers: Record<string, string> }> = [];
  const fetchFn = (async (url: string, init: { method: string; body: string; headers: Record<string, string> }) => {
    calls.push({ url, method: init.method, body: JSON.parse(init.body), headers: init.headers });
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ Id: "CL-abc", DocumentId: "abc", id: 42 }),
    };
  }) as unknown as typeof fetch;
  const config = vtexConfigFromEnv({
    VTEX_ACCOUNT: "loja-teste",
    VTEX_APP_KEY: "chave",
    VTEX_APP_TOKEN: "token",
    VTEX_WAREHOUSE_ID: "1_1",
  });
  const transport = new VtexHttpTransport(config, fetchFn);

  await transport.upsert("categories", "1", { Name: "Roupas", FatherCategoryId: null }, undefined);
  await transport.upsert("brands", "loja", { Name: "Loja" }, undefined);
  await transport.upsert("products", "1", { Name: "Camiseta", BrandId: 7 }, undefined);
  await transport.upsert("skus", "1", { Name: "P", RefId: "p", IsActive: false }, undefined);
  await transport.upsert("skus", "1", { Name: "P", RefId: "p" }, "99");
  await transport.upsert("prices", "1", { skuId: "99", basePrice: 10, listPrice: 12 }, undefined);
  await transport.upsert("stock", "1", { skuId: "99", quantity: 3, unlimitedQuantity: false }, undefined);
  const customer = await transport.upsert(
    "customers",
    "1",
    { email: "a@exemplo.com", firstName: "Ana", lastName: "Silva" },
    undefined,
  );
  await transport.upsert(
    "coupons",
    "1",
    { couponCode: "BEM10", utmSource: "storhe-bem10", isArchived: false },
    undefined,
  );

  const byUrl = (part: string) => calls.find((c) => c.url.includes(part));
  assert.ok(byUrl("/api/catalog/pvt/category/"));
  assert.ok(byUrl("/api/catalog/pvt/brand/"), "marca é passo obrigatório");
  assert.equal(byUrl("/api/catalog/pvt/product/")?.body["BrandId"], 7);
  const skuCreate = calls.filter((c) => c.url.includes("stockkeepingunit"))[0];
  assert.equal(skuCreate?.body["IsActive"], false, "criar SKU ativo retorna 400");
  assert.equal(skuCreate?.body["ActivateIfPossible"], true);
  const skuUpdate = calls.filter((c) => c.url.includes("stockkeepingunit"))[1];
  assert.equal(skuUpdate?.body["IsActive"], true);
  assert.equal(skuUpdate?.body["Id"], 99);
  const price = byUrl("pricing/prices/99");
  assert.ok(price?.url.startsWith("https://api.vtex.com/loja-teste/"), price?.url);
  assert.equal(price?.headers["accept"], "application/vnd.vtex.pricing.v3+json");
  assert.ok(!("costPrice" in (price?.body ?? {})), "custo não é inventado");
  const stock = byUrl("/inventory/skus/99/warehouses/1_1/quantity");
  assert.equal(stock?.method, "PATCH");
  assert.equal(customer.targetId, "abc", "DocumentId sem prefixo, não Id CL-");
  const coupon = byUrl("/api/rnb/pvt/coupon/");
  assert.ok(!("discountPercent" in (coupon?.body ?? {})), "cupom não carrega desconto");

  await assert.rejects(
    transport.upsert("orders", "1", { orderId: "origem-1" }, undefined),
    /não tem endpoint documentado/,
    "pedido histórico recusado em vez de endpoint inventado",
  );
});
