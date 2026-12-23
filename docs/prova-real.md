# Prova real: motor em código de terceiros

Em 2026-12-23 o motor saiu das fixtures e foi rodado, sem executar nenhum
código de terceiros, sobre duas lojas open source reais clonadas (shallow)
fora do repositório. Este documento registra os números medidos, o que o
leitor acertou, perdeu e inventou na amostragem manual, as correções que a
prova forçou e o que ainda falta para a prova final em conta VTEX real.

Reproduzir: `npm run prova-real` clona as duas lojas em `prova-real/`
(ignorado pelo git), roda `analyze --target faststore` e imprime as
métricas. Nada de código de terceiros é commitado; os testes das correções
usam trechos sintéticos mínimos derivados dos padrões reais.

## Bagisto (Laravel modular, loja completa)

Clone shallow de `github.com/bagisto/bagisto`, commit observado `5e3be29`,
153 MB, 4.462 arquivos, pacotes em `packages/Webkul/*` (Shop, Admin,
Product, Checkout, CartRule, CatalogRule, Payment, Shipping, Stripe,
Paypal etc.), 573 views Blade, rotas em `packages/Webkul/<Pacote>/src/Routes/`,
views namespaced (`shop::`, `admin::`) via `loadViewsFrom`.

### Antes das correções

Crash em ~0,65 s: IR inválida por página/seção duplicada. Causas: o leitor
só reconhecia `resources/views` minúsculo (o Bagisto usa `Resources/views`)
e o slug colidia entre `cart-items.blade.php` e `cart/items.blade.php`.
O scanner antigo ainda cortava em 2.000 arquivos na ordem do filesystem,
com 3.709 arquivos legíveis no projeto.

### Depois das correções (medido)

| Métrica | Valor |
| --- | --- |
| Tempo de analyze | ~1,1 s |
| Arquivos lidos / ignorados | 3.644 / 609 (1 grande demais: JSON de produtos demo do instalador; resto é extensão/pasta ignorada) |
| Rotas | 530 (admin 385, account 55, api 44, storefront 43, checkout 3); 4 sem controller, 2 sem nome |
| Models / tabelas / code units | 259 / 152 / 336 (132 controllers, 204 services/helpers/repositories/carriers) |
| Páginas | 193 (admin 132, account 25, other 17, checkout 7, pdp 7, plp 2, home 1, search 1, content 1); 94 com URL |
| Seções | 491 (discard 373, generated-section 75, custom-component 40, native 2, content 1) |
| Interações | 72 (form 65, search 4, add-to-cart 3) |
| Perguntas para humano | 19 |
| Artefatos FastStore gerados | 82, IR válida |

### Acertos amostrados contra o código real

- Home, busca, CMS (`/page/{slug}`), compare, contato e conta do cliente
  com URL correta, ligando rota → controller → view namespaced.
- Regras reais detectadas com evidência no arquivo certo: motor de
  promoção com os quatro tipos de ação (`by_percent`, `by_fixed`,
  `cart_fixed`, `buy_x_get_y`), cupom, frete grátis por regra de carrinho,
  carrier free, carrier flat rate, preço especial com janela
  `special_price_from/to` e os nove meios de pagamento declarados em
  `payment-methods.php` (cashondelivery, moneytransfer, payglocal,
  paypal_smart_button, paypal_standard, payu, phonepe, razorpay, stripe).
- Integrações reais: Amazon S3, Elasticsearch, PayPal, PayU, PhonePe,
  Razorpay e Stripe. Resend aparece pelo `config/services.php` padrão do
  Laravel — sinal fraco, pode não estar ativo.
- Tokens reais extraídos do CSS/Tailwind (cores e fontes Inter/Poppins).
- 259 models batem com os 259 arquivos de model; 132 controllers batem
  com os arquivos em `Controllers/` (inclusive subpastas).

### Perdas honestas

- PDP/PLP resolvem por slug via `Route::fallback` no Bagisto: as views
  `shop::products.view` e `shop::categories.view` entram como página, mas
  sem URL própria na IR (a rota vira `ANY /{slug}`). Não inventamos padrão
  de URL; o redirect de produto/categoria precisa da lista de slugs do
  banco na migração real.
- Prefixo admin é dinâmico (`config('app.admin_url')`): rotas admin saem
  como `/{admin_url}/...` com confiança menor, sem inventar o valor.
- Variantes de tipo de produto (`products.view.types.*`) ainda contam
  como páginas pdp separadas; são parciais da PDP.
- Interações do Vue inline no Blade são detectadas por sinal, não por
  análise do componente: formulário via componente e handler sem palavra
  conhecida escapam.
- Regra profunda (condições de CartRule/CatalogRule, imposto, preço por
  grupo) vira intenção com evidência, não lógica executável — é o limite
  da heurística textual sem worker PHP com AST.

### Invenções encontradas e corrigidas

Inventar é o pior defeito; a prova achou e corrigiu:

- Framework "Symfony" falso, vindo de dependências `symfony/*` avulsas.
  Agora só `symfony/framework-bundle` conta.
- Regra de cupom com evidência em relatório administrativo; regra de
  promoção com evidência em arquivo de teste; sinais genéricos de
  dashboard/relatório virando "regra". Apertado: teste fora da extração,
  cupom só em contexto de carrinho/promoção, sinal genérico só em arquivo
  de domínio de regra.
- 3.584 seções e 570 perguntas na primeira rodada válida: folha de
  formulário (`error`, `control`, `label`) e componente repetido viravam
  seção/pergunta. Depois: 491 seções e 19 perguntas, com perguntas de
  baixa confiança agrupadas em lote com exemplos.
- Fragmento (ícone de share, captcha, preço parcial, filtro de categoria)
  contando como página. Agora parcial conhecida não é página.
- `contact-us` classificado como conta ("conta" dentro de "contact").
- Integração "Twilio/WhatsApp" vinda do ícone de compartilhar no
  WhatsApp. Agora exige Twilio ou WhatsApp API/business.
- Grupos de rota aninhados se engolindo (`/reporting/sales` virava
  `/sales` e colidia com outra página): cadeia de grupo restrita a
  métodos conhecidos com argumentos simples.

## vercel/commerce (Next.js headless)

Clone shallow de `github.com/vercel/commerce`, commit observado `f7521d5`.
O repositório está arquivado pela Vercel — é código real e representativo
de vitrine Next, mas não é loja mantida; registrado como limite da prova.

### Antes → depois (medido)

| Métrica | Antes | Depois |
| --- | --- | --- |
| Tempo | ~0,20 s | ~0,20 s |
| Páginas | 5 | 5 (home, content, pdp, search ×2 — exatamente os `page.tsx` reais) |
| Seções | 181 | 76 |
| Interações | 29 (search 11 repetida) | 18 (form 11, search 5, filter 1, add-to-cart 1) |
| Perguntas | 78 | 3 |
| Integrações | nenhuma | Shopify Storefront API, com nomes das variáveis de ambiente |
| Tokens | vazios | fonte Geist Sans do layout; cores seguem vazias porque a loja usa paleta padrão do Tailwind sem tema próprio — corretamente não inventado |

Acertos: as cinco páginas reais com tipo certo; busca, carrinho, seletor
de variante, galeria e relacionados classificados; add-to-cart detectado.
Perdas: título/SEO dinâmico de variável de ambiente não é inventado (fica
ausente, como deve); drawer de carrinho repetido via layout conta em cada
página; `searchParams` não é mais confundido com busca. Invenções
corrigidas: ícone, botão, skeleton, `Transition`/`Dialog` de biblioteca e
folha de preço virando seção e pergunta.

## Payloads VTEX contra a documentação oficial

Conferidos em 2026-12-23 contra a documentação oficial. Divergências
corrigidas no importador, cada uma com teste de transporte com fetch falso:

- **Marca é obrigatória**: produto VTEX exige marca associada. O
  importador agora cria a marca (nome da loja, para revisar) antes dos
  produtos. A demo passa de 42 para 43 registros.
- **Categoria**: sem campo `Slug` inventado; com `Title`, `Keywords`,
  `ShowInStoreFront` e `FatherCategoryId: null` na raiz.
- **Produto**: com `BrandId`, `DepartmentId` (categoria raiz), `IsVisible`,
  `Title`, `DescriptionShort`; update reenvia todos os campos com `Id`.
- **SKU**: criar ativo retorna 400 na VTEX. Criação nasce `IsActive: false`
  com `ActivateIfPossible: true`; ativação real exige imagem,
  especificações e dimensões, que o importador ainda não sobe.
- **Preço base**: endpoint era inventado. Agora
  `PUT https://api.vtex.com/{account}/pricing/prices/{itemId}` com
  `Accept: application/vnd.vtex.pricing.v3+json`, só `basePrice` +
  `listPrice`, sem custo inventado.
- **Estoque**: `PATCH .../warehouses/{warehouseId}/quantity` só com
  quantidade, sem zerar lead time. O warehouse precisa existir antes;
  `VTEX_WAREHOUSE_ID` continua com padrão `1_1` a confirmar na conta.
- **Cliente**: nome separado em `firstName`/`lastName`, `documentType`
  CPF/CNPJ, `isCorporate`, `localeDefault`; guarda o `DocumentId` sem
  prefixo (o `Id` vem com `CL-` e quebraria o PATCH). Endereço (entidade
  AD) ainda não migra.
- **Cupom**: não carrega desconto. Sai com `utmSource` determinístico
  (`storhe-<codigo>`) para associar à promoção correspondente, que ainda
  precisa ser criada — cupom sem promoção não concede desconto, e o
  relatório avisa.
- **Pedido histórico**: não há endpoint documentado de importação para
  dentro do OMS (a integração de pedidos é VTEX → ERP, via Feed/Hook; a
  listagem cobre os últimos dois anos). O transporte HTTP agora recusa
  esse recurso com erro explícito, por último na ordem, em vez de chamar
  endpoint inventado. O payload segue no mock/dry-run para
  replay/reconciliação.

Fontes oficiais consultadas:

- Categorias: https://developers.vtex.com/docs/guides/categories
- Produtos: https://developers.vtex.com/docs/guides/products
- SKUs: https://developers.vtex.com/docs/guides/skus
- Marcas: https://developers.vtex.com/docs/guides/brands
- Gerenciar produtos: https://developers.vtex.com/docs/guides/managing-products
- Importar preços: https://developers.vtex.com/docs/guides/erp-integration-import-prices
- Logistics API: https://developers.vtex.com/docs/api-reference/logistics-api
- Importar inventário: https://developers.vtex.com/docs/guides/erp-integration-import-inventory
- Master Data API: https://developers.vtex.com/docs/api-reference/masterdata-api
- Importar clientes: https://developers.vtex.com/docs/guides/import-customer-data
- Cupons com Promotions API: https://developers.vtex.com/docs/guides/creating-and-managing-coupons-with-promotions-api
- OMS: https://developers.vtex.com/docs/guides/orders-overview
- Integração de pedidos: https://developers.vtex.com/docs/guides/erp-integration-set-up-order-integration
- Autenticação por API keys: https://developers.vtex.com/docs/guides/api-authentication-using-api-keys
- Subconta QA FastStore: https://developers.vtex.com/docs/guides/migrating-store-framework-to-faststore

## O que falta para a prova final (depende de conta VTEX)

Não há sandbox público self-service confirmado. Os caminhos reais são:
programa de parceiros VTEX, um cliente/agência com conta VTEX criando
acesso, ou subconta QA isolada dentro de uma conta existente (o guia de
FastStore recomenda subconta QA para não misturar com produção). Sem isso,
payload continua conferido contra documentação, não contra conta real.

Checklist exato quando houver conta de homologação:

1. Criar appKey/appToken no Admin da conta (Account Settings → API Keys).
   O token aparece uma vez; guardar só em variável de ambiente, nunca em
   arquivo do repo.
2. Dar ao usuário da chave as permissões (roles do License Manager) dos
   módulos usados: Catalog, Pricing (modify prices), Logistics (inventory
   full access), Master Data, Promotions & Taxes e OMS somente leitura
   para reconciliação. Sem permissão a API responde 403.
3. Confirmar na conta: warehouse de estoque existente (ID real para
   `VTEX_WAREHOUSE_ID`), política comercial, marca/categoria de teste e
   como a conta trata imagem de SKU (ativação exige imagem).
4. Exportar dump da loja de origem e rodar a análise com dados:
   `npm run cli -- analyze <loja> --target faststore --dump <dump.sql> --out <saida>`
5. Dry-run da importação e conferir o plano:
   `npm run cli -- import --target vtex --ir <saida>/store-ir-v1.json`
6. Execução em homologação com credenciais só de ambiente
   (`VTEX_ACCOUNT`, `VTEX_APP_KEY`, `VTEX_APP_TOKEN`, `VTEX_WAREHOUSE_ID`):
   `npm run cli -- import --target vtex --ir <saida>/store-ir-v1.json --execute`
   conferindo recurso a recurso na conta (categoria → marca → produto →
   SKU → preço → estoque → cliente → cupom). Pedido histórico vai recusar
   por desenho; registrar a decisão com o cliente.
7. Reconciliação origem × destino: contagens, preços, estoque e clientes
   conferidos centavo a centavo; replay de pedidos históricos comparando
   preço/desconto/frete/total.
8. Compra de teste na loja nova (produto migrado, cupom com promoção
   associada, frete) e limpeza/rollback do que foi criado em homologação.

## Limites que continuam

- Leitura é heurística textual determinística, sem AST PHP/TS completo:
  regra profunda vira intenção com evidência e pergunta, não lógica.
- Imagem de produto/SKU, especificações, dimensões, endereço de cliente e
  promoção associada ao cupom ainda não migram.
- Pedido histórico não entra no OMS por API documentada.
- Nada foi validado contra conta VTEX real nem dentro do starter FastStore
  oficial com conta — essa é a homologação do checklist acima.
