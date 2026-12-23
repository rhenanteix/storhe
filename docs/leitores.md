# Leitores da Sto**rhe**

Leitor é a peça que traduz uma dimensão da loja de origem para a Store IR.
Este documento descreve o scanner que alimenta todos os leitores, cada leitor
construído hoje — o que ele detecta, o que extrai e onde estão os limites —
e como escrever um leitor novo pelo SDK.

A visão de conjunto está em [arquitetura.md](arquitetura.md); o modelo que os
leitores preenchem, em [store-ir.md](store-ir.md). Regra geral de todos os
leitores: **heurística textual determinística em TypeScript, sem LLM, sem
executar código do cliente, com evidência `arquivo:linha` e confiança por
item**. Ambiguidade vira pergunta para humano, nunca chute silencioso.

## Visão geral

Uma loja tem três dimensões independentes — backend/regras, frontend/vitrine
e dados — e cada leitor declara em qual dimensão trabalha. Vários leitores
podem rodar sobre o mesmo projeto: uma loja Laravel com vitrine Blade e dump
MySQL ativa o leitor Laravel, o leitor Blade e o leitor de dump; uma loja
Next.js headless ativa o leitor React/Next. Quem decide é o `supports` de
cada leitor sobre os arquivos escaneados — não há flag manual de tecnologia.

Os fragmentos devolvidos são fundidos na montagem da Store IR v1
(`src/readers/registry.ts`): integrações repetidas entre leitores são
mescladas (evidências e chaves de config unidas, confiança máxima), tokens de
vários leitores são combinados sem sobrescrever o primeiro valor, páginas são
ligadas às rotas pelo controller que retorna a view, e o mapa de IDs e a
lista de SEO são montados a partir do conjunto.

## O scanner seguro

Nenhum leitor recebe o projeto cru. Quem lê o disco é o scanner
(`src/scanner.ts`), e ele impõe as regras antes de qualquer leitor rodar:

- **`.env` nunca é lido** — nem `.env` nem variantes (`.env.*`). Segredo do
  cliente não entra no processo, no relatório nem nos artefatos. A validação
  da IR ainda reprova qualquer evidência que aponte para arquivo `.env`.
- **Pastas ignoradas**: `vendor/`, `node_modules/`, `.git/`, `dist/`,
  `build/`, `.next/`, `.nuxt/`, `coverage/`, `storage/`, `cache/` e
  `__pycache__/` ficam fora da leitura.
- **Extensões lidas**: `.php`, `.js`, `.jsx`, `.ts`, `.tsx`, `.vue`, `.json`,
  `.sql`, `.css`, `.scss` e `.html` (templates Angular e HTML de vitrine).
  Lockfiles (`composer.lock`, `package-lock.json`, `yarn.lock`,
  `pnpm-lock.yaml`) são excluídos: são enormes e não trazem sinal novo.
- **Limites reais**: no máximo **6.000 arquivos** lidos, **512 KB por
  arquivo** e **64 MB no total**. Arquivo acima de 512 KB é ignorado com
  aviso nomeando o arquivo.
- **Prioridade por relevância**: os candidatos são ordenados antes do corte —
  `composer.json`/`package.json` primeiro; depois rotas PHP, controllers,
  services/helpers/repositories/carriers, models, migrations, views da
  vitrine e componentes de frontend, config/providers, views de
  admin/installer, CSS/SCSS, JSON e, por último, testes, traduções e
  fixtures. Só então os limites são aplicados: se o projeto passa do teto,
  quem fica de fora é o de menor relevância para migração, e o aviso diz
  quantos arquivos ficaram de fora e por quê ("análise parcial — rode por
  módulo para cobrir o restante"). O corte nunca é silencioso nem na ordem
  arbitrária do filesystem.
- **Avisos e contagem de ignorados**: o resultado traz `warnings` e a
  contagem de ignorados por motivo (`env`, `extensao`, `grande`, `limite`,
  `pasta-ignorada`, `ilegivel`, `nao-regular`), que vão para a IR em
  `source.filesScanned`, `source.filesSkipped` e `source.warnings`.
- **Nunca executa código**: o scanner lê texto UTF-8 e devolve
  `{ path, content }` com caminho relativo. É só isso que um leitor recebe.

## Tabela dos leitores

| `id` | Dimensão | Tecnologia declarada | Profundidade | Arquivo |
| --- | --- | --- | --- | --- |
| `laravel-ts` | backend + dados | `laravel`, `eloquent-migrations` | `heuristica-textual` | `src/readers/laravel.ts` |
| `blade-css-ts` | frontend | `blade`, `css-tailwind` | `heuristica-textual` | `src/readers/blade.ts` |
| `react-next-ts` | frontend | `react-next` | `heuristica-textual` | `src/readers/react.ts` |
| `vue-nuxt-ts` | frontend | `vue-nuxt`, `css-tailwind` | `heuristica-textual` | `src/readers/vue.ts` |
| `angular-ts` | frontend | `angular`, `scss-css` | `heuristica-textual` | `src/readers/angular.ts` |
| `mysql-dump-ts` | dados | dump MySQL (via `--dump`) | parser de schema/dados reais, sem executar SQL | `src/readers/mysql-dump.ts` |

Os cinco primeiros passam pelo registro plugável (`defaultRegistry()`).
O leitor de dump é a exceção de forma: ele não implementa `StoreReader` nem
entra pelo registro — é chamado pela fatia FastStore quando `--dump` é
informado, popula `ir.data` e acrescenta `mysql-dump-ts` a
`source.readersUsed`. A profundidade dele também é diferente: ele lê schema e
valores reais do arquivo, mas o **mapeamento** tabela→entidade é heurístico
(com confiança e pergunta quando ambíguo), como detalhado no capítulo dele.

Leitores de backend além de Laravel (Symfony, WooCommerce, Magento, Node,
Python, Ruby, Java, C#, Go) e de dados além de MySQL são **desenho** no
diagrama de arquitetura, sem código hoje — ver a tabela de estado honesto em
[arquitetura.md](arquitetura.md#estado-honesto-por-peça).

## Leitor Laravel (`laravel-ts`)

Backend e regras de uma loja Laravel, mais as tabelas das migrations.

**Detecção (`supports`)**: existe `composer.json` na raiz contendo
`laravel/framework`, **ou** existe `routes/web.php` em algum nível do
projeto.

**O que extrai**:

- **Rotas**: `Route::get/post/put/patch/delete/any/resource/apiResource/fallback`
  em arquivos de rota, incluindo lojas modulares com rotas em pacotes
  (`packages/<vendor>/<pacote>/src/Routes/`). Grupos são resolvidos:
  `Route::controller(X::class)->prefix('checkout/cart')->group(...)`,
  `Route::prefix(...)->name(...)->group(...)` e
  `Route::group(['prefix' => 'admin'], ...)` compõem prefixo, controller e
  prefixo de nome, inclusive aninhados. Cada rota carrega método, URI, nome
  (quando há `->name(...)`), controller e action (nas formas
  `'Controller@action'`, `[Controller::class, 'action']` e
  `Controller::class.'@action'`), área inferida
  (`storefront`/`admin`/`api`/`checkout`/`account` — pelo URI, pelo nome da
  rota e pelo pacote) e confiança (0,95 com nome, 0,9 sem, 0,7 sob prefixo
  admin dinâmico). `resource`/`apiResource` viram método `RESOURCE`;
  `fallback` vira `ANY /{slug}`, porque fallback resolve slug qualquer
  (PDP/PLP por `url_key`) e inventar padrão de URL seria chute.
- **Models**: arquivos em `Models/*.php` — nome, `$table` explícita ou tabela
  inferida por convenção (marcada `tableInferred`, confiança menor),
  `$fillable`, `$casts` e relacionamentos
  (`belongsTo`/`hasMany`/`hasOne`/`belongsToMany`/`morphMany`/`morphTo`).
  Nome de model repetido entre pacotes ganha o namespace no `id` para não
  colidir na IR.
- **Migrations/tabelas**: cada `Schema::create('tabela', ...)` vira tabela
  com colunas, tipos, `nullable`, `unique` e `default`; `id()`,
  `timestamps()` e `softDeletes()` são expandidos. A mesma tabela em mais de
  uma migration é fundida, não duplicada.
- **Controllers e services**: unidades de código em `Controllers/`,
  `Services/`, `Helpers/`, `Repositories/` e `Carriers/` (em loja modular a
  regra mora nesses lugares, não só em Services), com métodos, visibilidade,
  parâmetros, tipo de retorno, sinais de regra por método e a view que o
  método retorna (`return view('...')`) — é isso que liga página à rota na
  montagem da IR.
- **Regras como intenção**: padrões concretos viram regra estruturada
  (condição → efeito, com destino sugerido na VTEX e confiança alta):
  desconto progressivo por limiar (`if ($subtotal >= N) { ... * 0.10 }`),
  cupom em contexto de carrinho/promoção, frete grátis acima de limiar,
  tabela de frete própria por CEP/peso, fidelidade (pontos por valor e
  cashback percentual), meios de pagamento citados e declarados em
  `config/payment-methods.php`, motor de promoção por tipo de ação
  (`by_percent`, `by_fixed`, `cart_fixed`, `buy_x_get_y`), frete grátis por
  regra de carrinho (`free_shipping`), carrier de frete grátis/valor fixo e
  preço especial com janela de vigência (`special_price_from/to`). Sinal
  genérico sem número, em arquivo de domínio de regra, vira regra de
  confiança baixa (0,45) **com pergunta**. Arquivos de teste, factories,
  seeders, migrations, config e rotas ficam fora da extração de regras.
- **Integrações por nome**: dependências de qualquer `composer.json` (raiz ou
  pacote), chaves de topo de `config/*.php` e nome de service/pacote indicam
  integrações conhecidas (pagamento, frete, ERP, e-mail, busca, storage,
  mensageria, analytics) — **só nomes de chave e de dependência, nunca
  valores de configuração**. Sinal fraco é tratado com cuidado: por exemplo,
  "Twilio/WhatsApp" exige Twilio ou WhatsApp API/business, não o ícone de
  compartilhar no WhatsApp.
- **Resíduo honesto**: service sem nenhum sinal de regra/integração vira
  pergunta ("o que ele faz e qual é o destino dele?"). Até 15, uma pergunta
  por service; acima disso, uma pergunta agrupada com exemplos.

**Limites honestos**:

- **Sem AST PHP**: é heurística textual estruturada (regex sobre código
  bem-formado de Laravel). O worker PHP com `nikic/php-parser` é desenho e
  plugaria pelo mesmo contrato subindo a profundidade para `ast-nativa`.
- **Prefixo admin dinâmico** (`config('app.admin_url')`) não é inventado: a
  URI sai como `/{admin_url}/...` com confiança menor, e a área é inferida
  pelo nome da rota/pacote.
- **Regra profunda vira intenção**: condições de regra de carrinho/catálogo,
  imposto, preço por grupo e afins são registrados como intenção com
  evidência e pergunta — não como lógica executável.
- Integração detectada por nome pode estar instalada e inativa (ex.: chave
  padrão do Laravel em `config/services.php`); o relatório mostra a
  evidência para o humano julgar.

## Leitor Blade (`blade-css-ts`)

Apresentação Blade + CSS/Tailwind. Não converte Blade para React linha a
linha: extrai a especificação da experiência.

**Detecção (`supports`)**: existe algum arquivo `.blade.php`.

**O que extrai**:

- **Views namespaced**: o mapa pasta→namespace é lido dos providers
  (`loadViewsFrom(__DIR__.'/../Resources/views', 'shop')`), então
  `shop::home.index` no controller liga com o arquivo certo em loja modular.
  Sem namespace, o nome da view vem do caminho após `Resources/views/`
  (maiúsculas ou minúsculas).
- **Páginas**: views referenciadas por controller (`view('...')`) são
  página; views incluídas por outra (`@include`, componente `<x-...>`) e não
  referenciadas são parciais e não viram página. Layouts, parciais,
  componentes, e-mails, erros e notificações ficam fora, assim como
  fragmentos conhecidos (ícone, captcha, preço parcial, filtro, share).
  Cada página é tipada pelo nome da view (`home`, `plp`, `pdp`, `search`,
  `account`, `checkout`, `admin`, `content`, `other`), com layout
  (`@extends` ou componente de layout), título e meta description literais
  (`@section('title', ...)` ou `<meta>` sem expressão) e `h1`. Tipo `other`
  baixa a confiança para 0,55 e gera pergunta.
- **Seções**: blocos semânticos (`section`/`aside`/`article`/`header`/
  `footer`/`nav` com class/id), seções aninhadas em segunda passada,
  `@include` fora de bloco e componentes Blade `<x-...>` (inclusive
  namespaced) — primitivos de formulário/UI (error, label, button, icon,
  skeleton…) são folha, não seção. Header/footer/newsletter do layout são
  herdados pelas páginas de vitrine (não por checkout/admin). Componente
  repetido na página é uma seção só. Cada seção é classificada
  (`native`/`generated-section`/`custom-component`/`content`/`discard`) com
  motivo e confiança; confiança abaixo de 0,6 gera pergunta (agrupada em lote
  acima de 15).
- **Conteúdo e interações**: títulos `h1`–`h3` e textos de
  `p`/`blockquote`/`li` por seção; formulários com método, action literal e
  campos, classificados por intenção (newsletter, busca, add-to-cart, frete
  por CEP, filtro, variação); e sinais fora de `<form>` para loja com Vue
  inline no Blade (`addToCart`, aplicar cupom, campo de busca, quantidade).
- **SEO**: title, meta description e `h1` literais por página (a montagem da
  IR monta a lista de SEO das páginas com URL).
- **Tokens CSS/Tailwind**: variáveis CSS (`--cor-primaria` etc.) classificadas
  em cores/fontes/raios/espaçamentos pelo nome, breakpoints de
  `@media (min-width: ...)`, `font-family` principal e cores/fontes do
  `tailwind.config.js|ts`.

**Limites honestos**:

- Interação de Vue inline no Blade é detectada por sinal, não por análise do
  componente: formulário via componente e handler sem palavra conhecida
  escapam.
- SEO só de literais: título/meta vindos de variável ou expressão Blade não
  são resolvidos (ficam ausentes, não inventados).
- Variantes de tipo de produto (`products.view.types.*`) podem contar como
  páginas PDP separadas; são parciais da PDP.
- A URL da página depende da ligação rota → controller → view feita na
  montagem da IR; página sem rota correspondente fica sem URL (ex.: PDP/PLP
  resolvidas por `Route::fallback`).

## Leitor React/Next (`react-next-ts`)

Apresentação React/Next + CSS/Tailwind, com a mesma especificação de
experiência dos outros leitores de frontend.

**Detecção (`supports`)**: `next` ou `react` nas dependências de algum
`package.json` **e** arquivo `.tsx`/`.jsx` com sinal de rota app/pages,
import de `react`/`next` ou markup JSX. Laravel+Vue sem `.tsx`/`.jsx` não
ativa o leitor.

**O que extrai**:

- **Páginas dos três roteadores**, com prioridade app router > pages router >
  React Router quando duas rotas reivindicam a mesma URL (a perdedora vira
  pergunta, não some em silêncio):
  - *App router*: `app/**/page.tsx|jsx`, com route groups `(grupo)` fora da
    URL, segmentos dinâmicos `[slug]`/`[...slug]`/`[[...slug]]`, pastas
    privadas `_pasta` e parallel routes `@slot` fora, e layouts aninhados
    herdados (seções antes/depois de `{children}` viram topo/rodapé).
  - *Pages router*: `pages/**`, com `index` como raiz, `_app` como layout
    herdado, `_document`/`_error` e `pages/api` fora (API é backend, não
    página).
  - *React Router*: `<Route path="..." element={<Comp />} />` e objetos de
    rota, só para URLs que app/pages não cobrem. Sem Next e com React
    Router, `src/pages/*` são tratados como componentes de rota, não como
    pages router.
- **Seções a partir de componentes resolvidos**: componente importado e usado
  no JSX é resolvido para o arquivo de origem (imports relativos, alias
  `@/`/`~/` e `paths` do `tsconfig`, seguindo barrel files) e vira seção com
  o conteúdo dele; subcomponentes entram até profundidade 3. Componente
  definido no próprio arquivo também entra. Primitivos conhecidos de
  biblioteca (ícone, botão, skeleton, `Transition`/`Dialog`…) não viram
  seção. Bloco semântico inline equivalente a componente já coletado é
  fundido, não duplicado.
- **`candidateReuse`**: seção vinda de componente React resolvido (importado
  ou local) é marcada como candidata a reaproveitamento/adaptação no
  FastStore, porque a origem já fala a língua do destino — com a nota de
  revisar props, dados e estilos. Pacote externo não resolvido vira seção
  curta **sem** `candidateReuse`. Seção classificada `native`/`discard`
  nunca é candidata.
- **SEO**: `export const metadata`, `generateMetadata` (objeto retornado),
  `openGraph` como reserva, `<title>` e `<meta name="description">` de
  `Head`, e `h1` — inclusive `h1` com expressão JSX e fallback literal.
- **Tokens, integrações e analytics**: pela base compartilhada (abaixo),
  incluindo fonte de `next/font/google` e Geist.
- **Perguntas**: URL reivindicada por mais de uma rota e rota dinâmica sem
  entidade reconhecível (ex.: `/[slug]` solto) geram pergunta com evidência.

**Limites honestos**:

- Sem AST completo de TypeScript/JSX: a leitura é textual estruturada.
  Componente montado dinamicamente ou via render function pode não gerar
  seção com conteúdo.
- SEO dinâmico (título vindo de variável de ambiente ou de dado) não é
  inventado: fica ausente.
- Drawer de carrinho repetido via layout conta em cada página que o herda.

## Leitor Vue/Nuxt (`vue-nuxt-ts`)

Apresentação Vue/Nuxt. Não traduz Vue para React: extrai a especificação e o
gerador reconstrói a vitrine. Componente Vue **não** é `candidateReuse`.

**Detecção (`supports`)**: existe arquivo `.vue`. Dependência `vue`/`nuxt` no
`package.json` sem nenhum `.vue` (ex.: fixture Laravel com Vite) não ativa o
leitor.

**O que extrai**:

- **Páginas**, nesta ordem de fonte: rotas Nuxt de `pages/` (recursivo,
  `index.vue` como raiz, `[[slug]]` opcional normalizado para `[slug]`);
  Vue Router (objetos de rota em `router/`, `router.ts`, `routes.ts` ou com
  `createRouter`, com `children` aninhados, `:slug` convertido para `[slug]`
  e catch-all `:pathMatch(.*)*` para `[...pathMatch]`) só para URLs que
  `pages/` não cobre; e, como reserva, `views/` com URL inferida do nome
  (confiança menor, evidência dizendo que foi inferida). Rota do Vue Router
  com componente não resolvido vira pergunta. Duas páginas reivindicando a
  mesma URL (comparada por padrão, parâmetro vira `[]`): mantém a primeira e
  pergunta. `.vue` sem nenhuma página encontrada também vira pergunta.
- **SFC dissecado**: cada `.vue` é separado em `<template>`, `<script>` e
  `<style>`; as seções vêm dos componentes usados no template (auto-import do
  Nuxt, incluindo prefixo de pasta — `components/base/Botao.vue` é
  `<BaseBotao/>` —, imports relativos e alias `~/`/`@/`/`~~/`/`@@/`,
  `defineAsyncComponent` e `<component :is="NomeLiteral">`) mais os blocos
  semânticos inline. Tags embutidas (`NuxtLink`, `RouterView`, `Transition`,
  `ClientOnly`…) não viram seção. Componente aninhado (newsletter no rodapé)
  entra uma vez por página.
- **Casca e layout**: `app.vue` e o layout declarado
  (`definePageMeta({ layout })`, `layout: "x"` do Nuxt 2, `layout: false`
  desliga; sem declaração, `layouts/default.vue`) envolvem a página — o que
  fica antes/depois do slot vira topo/rodapé herdado. Checkout/admin não
  herdam header/footer.
- **SEO**: literais de `useHead`, `useSeoMeta`, `definePageMeta` e `head` do
  Nuxt 2, mais `meta.title` da rota do Vue Router como reserva, e o `h1` do
  template ou das seções.
- **Tokens**: CSS/SCSS/Tailwind pela base compartilhada, mais variáveis
  CSS/SCSS, breakpoints e `font-family` dos blocos `<style>` dos SFCs.
- **Integrações e analytics**: pela base compartilhada, incluindo chamadas
  `$fetch`/`useFetch`/`useAsyncData`.

**Limites honestos** (declarados no cabeçalho do arquivo):

- SEO só de literais de string: título vindo de variável/`computed` não é
  resolvido.
- Componente dinâmico (`<component :is="variavel">`) e render function sem
  `<template>` não geram markup de seção.
- Tokens de `<style>` no SFC são extraídos, mas valores vindos de tema JS/TS
  fora de `tailwind.config` não são interpretados.

## Leitor Angular (`angular-ts`)

Frontend Angular. Não traduz Angular para React: extrai a especificação e o
gerador reconstrói a vitrine. Nenhum componente Angular é `candidateReuse`.

**Detecção (`supports`)**: `@angular/core` nas dependências com algum
`@Component` no código; ou arquivo de rotas (`*.routes.ts`,
`app-routing*.ts`, `*-routing.module.ts`) com `RouterModule`/`@angular/router`;
ou `@angular/core` com `RouterModule.forRoot/forChild`.

**O que extrai**:

- **Páginas a partir das rotas**: arrays de rota descobertos em
  `RouterModule.forRoot/forChild(...)`, `provideRouter(...)`, constantes
  tipadas `const rotas: Routes = [...]` e arrays exportados em arquivos
  `*.routes.ts`/`*.routing.ts`/`*-routing.module.ts`. Entradas com `path`,
  `component`, `children`, `redirectTo`, `title` e `data.title` são
  expandidas recursivamente compondo a URL. `loadChildren` e `loadComponent`
  preguiçosos são resolvidos para o arquivo de rotas/componente alvo
  (incluindo convenções `-routing.module.ts` e `.routes.ts`); ciclo de
  `loadChildren`, módulo não resolvido e componente não resolvido viram
  pergunta com evidência, e a página entra marcada como não resolvida em vez
  de sumir. Uma página por URL: duplicata com outro componente vira pergunta.
- **Componentes**: cada `@Component({...})` vira componente com seletores,
  nome da classe e template — `templateUrl` resolvido por caminho relativo
  para o `.html`, ou `template` inline literal. Template ausente baixa a
  confiança da página. Arquivos `.spec.ts`/`.test.ts`/`.d.ts` ficam fora.
- **Seções**: blocos semânticos do template da página, componentes filhos
  usados por seletor no template (recursivo, uma vez por página), formulários
  fora de bloco semântico como seção própria, e header/footer herdados do
  `AppComponent` (componentes de layout usados nele) nas páginas de vitrine —
  sem duplicar o que a página já inclui e sem herdar em checkout/admin.
  `router-outlet` e tags `ng-*` não viram seção.
- **SEO**: `title` da rota, `Title.setTitle('...')` literal e
  `Meta.addTag/updateTag/addTags` com `name: 'description'` ou
  `property: 'og:description'`, mais o `h1` do template. Valor com
  interpolação `${...}` não é resolvido.
- **Integrações**: pela base compartilhada, mais serviços Angular — injeção
  por construtor, `inject(...)` e declaração de classe `*Service` associada
  a integração conhecida (pagamento, frete, ERP, e-mail, busca, analytics);
  serviço genérico de pagamento/frete/analytics só entra se a categoria ainda
  não tem integração; `HttpClient` com URL montada (`environment.apiUrl`,
  `/api/`) vira "API própria da loja". Só nomes de chave
  (`environment.<nome>`), nunca valores.
- **Tokens**: SCSS/CSS e Tailwind pela base compartilhada.

**Limites honestos**:

- Sem AST completo: decorators, arrays de rota e templates são lidos
  textualmente e resolvidos por caminho. Rota montada dinamicamente (array
  construído por função) não é expandida.
- Nome de classe duplicado sem import que desambigue gera pergunta e usa o
  primeiro candidato.
- SEO só de literais; título/meta calculados em runtime ficam ausentes.

## Leitor de dump MySQL (`mysql-dump-ts`)

A dimensão de dados com valores reais. É acionado por `--dump caminho.sql` na
análise `--target faststore` e popula `ir.data`. **Só MySQL**: não há leitor
de Postgres, MongoDB ou outro banco hoje (desenho).

**Parser sem executar SQL**: `CREATE TABLE` e `INSERT` (valores em tuplas ou
`INSERT ... SET`, com ou sem lista de colunas) são parseados como texto,
respeitando strings com escapes, comentários de linha/bloco e comentários
condicionais do mysqldump. Qualquer outro statement (`SET`, `LOCK TABLES`,
`USE`, `DROP`, `ALTER`, `CREATE INDEX`…) é ignorado e contado, nunca
executado. Função/expressão em valor (`NOW()`, `CURRENT_TIMESTAMP`) é
guardada como texto, não avaliada. Limites padrão: **64 MB** de arquivo,
**200.000 linhas** e **100.000 caracteres por valor** — acima disso a leitura
é recusada/interrompida com erro explicando o limite.

**Mapeamento PT/EN**: cada entidade da IR tem aliases de tabela e sinônimos de
coluna em português e inglês, com campos obrigatórios:

| Entidade | Tabelas aceitas (exemplos) | Obrigatórios |
| --- | --- | --- |
| `categories` | `categorias`, `categories`, `departamentos` | `id`, nome |
| `products` | `produtos`, `products`, `itens_catalogo` | `id`, nome, preço |
| `skus` | `produto_variacoes`, `variacoes`, `skus` | `id`, `produto_id` |
| `customers` | `clientes`, `customers`, `compradores` | `id`, e-mail |
| `coupons` | `cupons`, `coupons`, `promocoes` | `id`, código |
| `orders` | `pedidos`, `orders`, `vendas` | `id`, total |
| `orderItems` | `pedido_itens`, `order_items` | `id`, `pedido_id`, quantidade, preço unitário |

O score combina o nome da tabela (alias exato vale mais que alias como parte
do nome) com a cobertura de colunas reconhecidas. Colunas aceitas incluem,
por exemplo, `nome|name|titulo|title`, `preco|price|valor|preco_venda`,
`estoque|stock|quantidade_estoque`, `documento|cpf|cnpj`, `codigo|code`,
`valor_total|grand_total`. Cada mapeamento escolhido fica registrado em
`ir.data.mappings` com tabela, colunas, confiança e evidência; cada registro
carrega a evidência da linha do `INSERT`.

**Ambiguidade vira pergunta e a entidade fica de fora**: se as duas melhores
tabelas candidatas a uma entidade estão a menos de 0,05 de score, nenhuma é
importada — a pergunta nomeia as duas e a entidade só entra depois da decisão
humana. Importar a tabela errada migra dado errado; ficar de fora é o
comportamento correto.

**`users` com confiança baixa**: tabela `users`/`usuarios` pode ser cliente ou
admin. Ela mapeia para `customers` com score baixo (0,6 + cobertura) e, como
todo mapeamento abaixo de 0,75, gera pergunta de confirmação — mas entra na
IR marcada com a confiança baixa, para o humano confirmar antes de importar.

**Colunas sensíveis descartadas**: coluna cujo nome casa
`senha|password|passwd|pwd|hash|token|secret|api_key|private_key|remember` é
descartada na leitura — o valor nem entra na IR — e listada em
`ir.data.source.droppedSensitiveColumns`. A validação da IR ainda varre os
dados e reprova qualquer chave sensível que tenha entrado por acidente.

**Máscaras**: e-mail, documento e telefone de cliente entram na IR porque a
importação precisa deles, mas relatório e log usam máscara
(`maskEmail`: primeira letra + domínio; `maskDocument`: só os 2 últimos
dígitos; `maskPhone`: só os 4 últimos). O JSON da IR com dados é arquivo
sensível e deve ser tratado como tal — ver
[seguranca-e-privacidade.md](seguranca-e-privacidade.md).

**SKU sintetizado**: produto sem variação ganha um SKU único sintetizado
(`id` `produto-<id>`, `refId` do slug quando há, preço promocional ou preço,
estoque do produto, `synthesized: true`, confiança 0,8), porque o destino
exige SKU. SKU real da tabela de variações tem `synthesized: false`.

**Limites honestos**:

- Só MySQL (dump estilo mysqldump). Dump de outro banco não é lido.
- Tabela fora dos aliases conhecidos não é mapeada; coluna fora dos sinônimos
  não é aproveitada. O mapeamento é heurístico e a confiança diz o quanto.
- Linha sem campo obrigatório válido (produto sem preço, cliente sem e-mail)
  é ignorada com aviso.
- Imagem de produto é lida como campo quando existe a coluna, mas o
  importador ainda não sobe imagem/especificação/dimensão de SKU — ver
  [geradores-e-importador.md](geradores-e-importador.md).

## A base compartilhada de frontend (`frontend-shared.ts`)

Blade tem extração própria de páginas/seções/tokens; React, Vue e Angular
compartilham a base que garante que os três devolvam **a mesma especificação
de experiência** para a IR:

- **Classificação de seção** (`classifyFrontendSection`): pelo nome da seção
  e pelo tipo da página — checkout/admin descartam; header/footer/menu viram
  seção gerada; busca, carrinho/checkout e filtros são nativos do destino;
  calculadora de frete é componente customizado; hero/vitrine/FAQ/newsletter
  e afins viram seção gerada; conteúdo institucional vai para o CMS; sem
  correspondência óbvia, componente customizado com confiança 0,5 e pergunta.
  Sempre com motivo (`rationale`) em português.
- **Montagem de páginas** (`finalizeFrontendPages`): transforma os drafts de
  cada leitor em páginas/seções/perguntas da IR — IDs únicos, headings e
  textos extraídos, interações por seção, `candidateReuse` só quando o leitor
  marcou e a classificação não é nativa/descartada, página sem bloco vira
  seção única de conteúdo, tipo `other` com confiança 0,55 e pergunta, e
  agrupamento das perguntas de seção acima de 15.
- **Interações** (`interactionsFromMarkup`): formulários com campos, método,
  action/handler (`onSubmit`, `@submit`, `(ngSubmit)`) e nota de validação,
  classificados por intenção (newsletter, checkout, frete por CEP,
  add-to-cart, busca, filtro, variação); e sinais fora de form (botão
  comprar, campo de busca/CEP, select de filtro/variação). `searchParams`
  (query string) não é confundido com busca.
- **Tipo de página** (`pageTypeFromUrlOrName`): home, checkout, admin,
  conta, busca, PLP/PDP (com parâmetro dinâmico), conteúdo ou `other`, a
  partir da URL ou do nome — em português e inglês.
- **Tokens** (`parseDesignTokens`): variáveis CSS e SCSS, `font-family`,
  breakpoints, cores/fontes/raios do `tailwind.config` e fonte de
  `next/font/google`/Geist, classificados por nome em
  cores/fontes/raios/espaçamentos, com evidência (máximo de 20).
- **Integrações e analytics** (`detectFrontendIntegrations`,
  `analyticsEventsOf`): serviços conhecidos por nome/host/dependência,
  chamadas de API (`fetch`, `axios`, `$fetch`, `useFetch`, `HttpClient`)
  classificadas como serviço conhecido, API própria ou API externa por host —
  com a URL sem query string na evidência, para não carregar chave — e
  eventos de `gtag`/`fbq`/`dataLayer`/`track`. Só nomes de chave de
  configuração (`process.env.<NOME>`, `import.meta.env.<NOME>`,
  `environment.<nome>`), nunca valores.

## Confiança e perguntas

Confiança é um número de 0 a 1 por item, atribuído pela heurística que o
detectou: padrão concreto com número (limiar + percentual) vale mais que
sinal genérico; rota com nome vale mais que rota sem nome; tabela com alias
exato vale mais que `users`. A escala é comparável dentro do motor, mas não é
probabilidade calibrada — é o termômetro que decide o que precisa de humano:

- **Abaixo de 0,6**, item crítico vira pergunta. Para regra, a validação da IR
  **reprova** regra de confiança baixa sem pergunta correspondente.
- Pergunta carrega `id`, tópico, texto em português, motivo, confiança e
  evidência — o humano decide olhando o mesmo arquivo:linha que o motor viu.
- **Agrupamento**: resíduo em escala não vira centenas de perguntas. Services
  sem sinal acima de 15 e seções sem correspondência acima de 15 viram uma
  pergunta só, com a contagem e até 8 exemplos nomeados. O resíduo continua
  visível; só não inunda o relatório.
- Ambiguidade de dados é o caso mais duro: entidade ambígua **fica fora** da
  IR até a decisão, em vez de entrar com confiança baixa.

As perguntas aparecem na IR (`questions`), no relatório de paridade e no
resumo da CLI ("N perguntas para humano"). Respondê-las é trabalho de revisão:
editar a especificação em `.rhe` quando a decisão é declarativa (regra,
redirect) ou ajustar a origem/mapeamento e rodar de novo — ver
[guia-de-migracao.md](guia-de-migracao.md).

## Como escrever um leitor novo

Um leitor novo é um `StoreReader` registrado no registro. O núcleo, a IR e os
geradores não mudam. O contrato completo, de `src/readers/sdk.ts`:

```ts
export interface ReaderCapability {
  dimension: Dimension; // "backend" | "frontend" | "dados"
  technology: string; // ex.: "php", "laravel", "blade", "css", "mysql"
  extracts: string[]; // o que o leitor extrai, em pt-BR, para o relatório
  depth: "heuristica-textual" | "ast-nativa" | "schema-real";
}

export interface ReaderContext {
  files: ScannedFile[]; // { path, content } já escaneados com segurança
  projectName: string;
}

export interface ReaderFragment {
  routes?: IrRoute[];
  models?: IrModel[];
  tables?: IrTable[];
  codeUnits?: IrCodeUnit[];
  integrations?: IrIntegration[];
  rules?: RuleIntent[];
  pages?: IrPage[];
  sections?: IrSection[];
  tokens?: DesignTokens;
  questions?: HumanQuestion[];
}

export interface StoreReader {
  id: string;
  name: string;
  capabilities: ReaderCapability[];
  supports(context: ReaderContext): boolean;
  read(context: ReaderContext): ReaderFragment;
}
```

Exemplo mínimo, coerente com os tipos reais — um leitor de backend fictício
que detecta rotas num framework imaginário:

```ts
import type { IrRoute } from "../store-ir-v1";
import { lineAt, slugify, type ReaderContext, type ReaderFragment, type StoreReader } from "./sdk";

export const exemploReader: StoreReader = {
  id: "exemplo-ts",
  name: "Leitor Exemplo (TypeScript determinístico)",
  capabilities: [
    {
      dimension: "backend",
      technology: "exemplo",
      extracts: ["rotas"],
      depth: "heuristica-textual",
    },
  ],
  supports(context: ReaderContext): boolean {
    // Sinal forte e barato: manifesto com a dependência do framework.
    return context.files.some(
      (f) => f.path === "package.json" && f.content.includes('"exemplo-framework"'),
    );
  },
  read(context: ReaderContext): ReaderFragment {
    const routes: IrRoute[] = [];
    for (const file of context.files) {
      if (!file.path.endsWith(".ts")) continue;
      for (const m of file.content.matchAll(/rota\(\s*"(GET|POST)"\s*,\s*"([^"]+)"/g)) {
        const method = m[1] ?? "GET";
        const uri = m[2] ?? "/";
        routes.push({
          id: `route:${slugify(`${method}-${uri}`)}`,
          method,
          uri,
          area: "storefront" as const,
          confidence: 0.9,
          evidence: [
            {
              file: file.path,
              line: lineAt(file.content, m.index ?? 0),
              detail: `rota("${method}", "${uri}")`,
            },
          ],
        });
      }
    }
    return { routes };
  },
};
```

Registro: acrescente o leitor ao `defaultRegistry()` em
`src/readers/registry.ts` (ou injete outro `ReaderRegistry` em
`buildStoreIrV1`). O registro **recusa `id` duplicado** e **recusa leitor sem
capacidade declarada**, com erro nomeando o leitor. A ordem de registro é a
ordem de execução; fragmentos são fundidos, então leitor novo não deve
assumir que é o único a preencher um campo.

Regras que um leitor novo precisa cumprir — são as mesmas dos leitores
existentes, e a validação da IR cobra parte delas:

1. **Evidência `arquivo:linha` em todo item**, com caminho relativo e linha
   1-based (use `lineAt` do SDK). Item sem evidência reprova a IR.
2. **Confiança honesta** entre 0 e 1: padrão concreto vale mais que sinal
   genérico. Não infle para calar pergunta.
3. **Nunca ler `.env` nem executar código.** O scanner já garante os dois;
   não contorne lendo o disco por conta própria nem avaliando expressão da
   origem. Integração se detecta por nome de config/dependência, nunca por
   valor de credencial.
4. **Pergunta em vez de chute**: ambiguidade real e item crítico de confiança
   baixa viram `HumanQuestion` com evidência. Em escala, agrupe acima de 15
   com exemplos, como os leitores atuais.
5. **Determinístico**: mesma entrada, mesma saída (exceto a data da IR).
   Ordene coleções por chave estável e desambigue IDs repetidos em vez de
   colidir.
6. **Profundidade declarada com honestidade**: heurística textual se declara
   `heuristica-textual`, mesmo que o leitor seja "profundo". Só declare
   `ast-nativa` com parser nativo de verdade.
7. **`supports` barato e específico**: sinal forte (manifesto, arquivo
   característico), sem ativar em projeto vizinho — dependência sem arquivo
   da tecnologia não basta, como mostra o leitor Vue.

**Teste esperado**: fixture mínima da tecnologia (loja de exemplo em
`fixtures/`) e teste cobrindo, no mínimo: o leitor ativa na fixture e não
ativa nas outras; os itens esperados entram com evidência e confiança; a IR
montada valida; ambiguidade da fixture vira pergunta; e segredo de `.env` da
fixture não aparece em IR nem artefatos. É o padrão dos testes atuais em
`tests/` (`frontend-readers.test.ts`, `faststore-slice.test.ts`), rodados com
`npm test`.

## Para onde ir daqui

- [arquitetura.md](arquitetura.md) — o desenho inteiro e o estado por peça
- [store-ir.md](store-ir.md) — os tipos que os fragmentos preenchem
- [geradores-e-importador.md](geradores-e-importador.md) — o que consome a IR
- [seguranca-e-privacidade.md](seguranca-e-privacidade.md) — scanner, segredos e PII em detalhe
- [prova-real.md](prova-real.md) — os leitores rodados em código real de terceiros
- [perguntas-frequentes.md](perguntas-frequentes.md) — dúvidas comuns
- [README.md](README.md) — índice da documentação
