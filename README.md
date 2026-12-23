<p align="center">
  <img src="docs/assets/storhe-logo.webp" alt="Sto**rhe**" width="220">
</p>

<h1 align="center">Sto<strong>rhe</strong></h1>

<p align="center">
  <strong>Sua loja, em qualquer plataforma. Sem perder o que ela sabe fazer.</strong>
</p>

<p align="center">
  <img alt="Licença MIT" src="https://img.shields.io/badge/licen%C3%A7a-MIT-6d28d9">
  <img alt="Node 20 ou superior" src="https://img.shields.io/badge/Node-%E2%89%A520-1e1b4b">
  <img alt="TypeScript strict" src="https://img.shields.io/badge/TypeScript-strict-2563eb">
  <img alt="53 testes" src="https://img.shields.io/badge/testes-53%2F53-0f766e">
</p>

A Sto**rhe** é um **motor de migração de ecommerce**. Ela lê uma loja sob
medida inteira — código, banco de dados, regras de negócio, vitrine,
integrações e URLs — entende o que cada parte faz e gera a migração para a
plataforma de destino: dados, páginas, tema, redirects, plano de importação
e relatório de paridade.

Migrar uma loja não é copiar produtos de um lugar para outro. Uma loja de
verdade carrega anos de decisão embutida no código: o desconto que só vale
acima de certo valor, o frete grátis por região, o programa de fidelidade, a
página que converte, a URL que ranqueia no Google. Importadores comuns movem
linhas de tabela e abandonam tudo isso para trás. A Sto**rhe** existe para
migrar a loja **com o comportamento dela**.

## O problema

Toda loja sob medida um dia bate no teto da própria plataforma: manutenção
cara, checkout frágil, dificuldade de escalar, time refém de código legado.
A saída é migrar para uma plataforma madura — VTEX, Shopify — mas a migração
manual é um projeto de meses, orçado no escuro, porque ninguém sabe ao certo
o que existe dentro da loja antiga até abrir o código.

A Sto**rhe** troca o escuro por evidência. Antes de qualquer linha ser
reescrita, ela inventaria a loja inteira, classifica cada item pelo destino
que ele merece e entrega o plano completo da migração, com a origem de cada
conclusão apontada no arquivo e na linha.

## Como ela trabalha

Uma loja tem três dimensões independentes — **backend e regras**,
**frontend e vitrine**, **dados** — e cada uma é lida pela peça certa. Todo
leitor segue o mesmo contrato: declara o que sabe ler, devolve fragmentos
estruturados com **evidência** (`arquivo:linha`) e **confiança**, e transforma
incerteza em pergunta para um humano em vez de chute silencioso.

```text
leitores de origem  →  Store IR  →  geradores de destino
(backend, frontend,    (modelo       (FastStore, Shopify,
 dados)                 da loja)      VTEX IO)
```

O que ela encontra, ela classifica:

| Destino | Significado |
| --- | --- |
| **Nativo** | A plataforma de destino já faz isso; usa-se o dela |
| **Migra como dado** | Catálogo, clientes, pedidos, cupons, conteúdo |
| **Gera tema/seção** | A vitrine renasce como componente do destino |
| **Gera app** | Regra sem equivalente nativo vira extensão da plataforma |
| **Reescreve com decisão** | Item crítico ou ambíguo para em portão humano |
| **Descarta** | Carrinho, checkout e admin próprios não atravessam: o destino tem os dele |

## Store IR: a língua no meio do motor

<p align="center">
  <img src="docs/assets/store-ir-logo.webp" alt="Store IR" width="160">
</p>

A **Store IR** é a representação intermediária da loja: um modelo único,
versionado e validado que descreve a loja inteira sem depender de nenhuma
plataforma. Nela, uma regra de negócio deixa de ser "um trecho de PHP" e
passa a ser intenção estruturada:

```json
{
  "type": "free-shipping",
  "when": { "subtotal_gte": 299 },
  "effect": { "shipping": 0 },
  "evidence": "app/Services/FreteService.php:14",
  "confidence": 0.92
}
```

É a Store IR que impede a Sto**rhe** de virar uma coleção de conversores
artesanais. Cada origem traduz a loja **para** a Store IR; cada destino gera
**a partir** dela. Laravel, WooCommerce ou Django de um lado; FastStore,
Shopify ou VTEX IO do outro — o meio não muda. Como compiladores fazem com
linguagens, a Sto**rhe** faz com lojas: **uma representação, muitos leitores,
muitos geradores.**

A Store IR carrega catálogo e entidades, regras como intenção, páginas e
seções da vitrine, tokens visuais, conteúdo, interações, URLs e SEO,
integrações, mapa de IDs origem→destino e as perguntas que aguardam decisão
humana. Ela é validada automaticamente: seção órfã, regra sem evidência ou
confiança baixa sem pergunta reprovam a geração antes de qualquer artefato
nascer errado.

E a Store IR tem forma legível: a **linguagem `.rhe`**, declarativa como
Terraform ou schema do Prisma, com extensão própria. A mesma regra acima,
escrita para humano revisar e editar:

```rhe
rule frete_gratis {
  kind shipping
  when cart.subtotal >= 299.00
  then shipping = 0
  confidence 0.9
  evidence "app/Services/FreteService.php:10" "Retorna frete 0 a partir de R$ 299"
}
```

Toda análise emite o `loja.rhe` da loja; o compilador transforma `.rhe` em
Store IR JSON com checagem de tipos nas condições e erros em português com
linha e coluna, e qualquer IR descompila de volta para `.rhe` canônico —
ida e volta idêntica, provada por teste. Sem loops nem funções por desenho:
a loja se descreve, quem executa é o motor. Sintaxe completa em
[`docs/linguagem-rhe.md`](docs/linguagem-rhe.md), exemplo comentado em
[`examples/mini-loja.rhe`](examples/mini-loja.rhe) e highlight para VS Code
em [`editors/vscode/`](editors/vscode/).

## O que ela entrega

Rodando sobre um projeto Laravel com vitrine Blade — ou com vitrine
React/Next, Vue/Nuxt ou Angular — a Sto**rhe** produz:

- **Diagnóstico completo** da loja: stack, rotas, models, tabelas, regras,
  integrações, páginas e seções — cada item com evidência e confiança.
- **Store IR v1** validada, pronta para revisão e para alimentar qualquer
  gerador.
- **Vitrine FastStore gerada**: páginas e seções em React/TSX, tema com os
  tokens visuais extraídos da loja original, conteúdo estruturado para o
  Headless CMS.
- **Redirects 301** de cada URL antiga para o endereço novo, protegendo o
  SEO acumulado.
- **Dados reais do banco**: com o dump MySQL da loja, a Store IR ganha
  categorias, produtos, SKUs, preços, estoque, clientes, pedidos com itens e
  cupons — mapeados por heurística com evidência e confiança, pergunta para
  humano quando o mapeamento é ambíguo, e colunas de senha/hash/token
  descartadas na leitura, sem nunca entrar em artefato.
- **Importador VTEX executável** em ordem de dependência — categorias,
  produtos, SKUs, preços, estoque, clientes, pedidos, cupons — dry-run por
  padrão, idempotente pelo mapa de IDs e retomável pelo estado persistido:
  rodar duas vezes atualiza em vez de duplicar, e uma falha no meio retoma
  de onde parou. Endpoints e payloads foram conferidos contra a
  documentação oficial da VTEX (marca obrigatória, SKU nasce inativo,
  preço base em `api.vtex.com/pricing`, cupom sem desconto próprio, pedido
  histórico sem importação documentada no OMS — o transporte HTTP recusa
  esse recurso em vez de inventar endpoint), mas ainda não foram validados
  contra uma conta VTEX real: a primeira execução real é validação
  assistida em homologação, conferindo recurso a recurso.
- **Preview FastStore verificável**: o TSX gerado compila com `tsc --noEmit`
  e renderiza HTML no servidor com os produtos reais do dump. Compilar e
  renderizar isolado não é o mesmo que estar validado dentro do starter
  FastStore oficial com conta VTEX — essa prova é a homologação.
- **Artefatos Shopify e VTEX IO**: CSV de produtos e redirects, seção Liquid,
  mapeamento de catálogo, manifest de app e interfaces de storefront.
- **Vitrine lida em quatro tecnologias**: Blade, React/Next (app e pages
  router, React Router), Vue/Nuxt (pages, SFCs, vue-router) e Angular
  (rotas, componentes, serviços) devolvem a mesma especificação de
  experiência para a Store IR — páginas classificadas, seções com motivo,
  conteúdo, interações, tokens, SEO, integrações e eventos de analytics.
  Componente React é marcado como candidato a reaproveitamento no
  FastStore, porque a origem já fala a língua do destino; Vue e Angular
  regeneram a vitrine a partir da especificação. A leitura é heurística
  textual determinística em TypeScript, sem AST completo.
- **Relatório de paridade**: o que conferir antes da virada, divergências
  conhecidas e perguntas pendentes. Migração boa não promete zero erro;
  ela **prova paridade antes de virar a chave**.

Na loja de exemplo que acompanha o repositório, a leitura encontra 15 rotas,
6 models, 7 tabelas, 7 regras de negócio como intenção, 6 páginas e 23
seções de vitrine, e gera 25 artefatos de destino — com 1 pergunta para
humano, exatamente onde a loja guarda uma decisão que código nenhum deveria
tomar sozinho. Com o dump de exemplo, entram 3 categorias, 6 produtos,
8 SKUs, 3 clientes, 4 pedidos com 7 itens e 2 cupons; a importação contra o
transporte mock cria 43 registros e a segunda rodada atualiza os mesmos 43,
sem duplicar nenhum. Nas lojas de exemplo Next, Nuxt e Angular que também
acompanham o repositório, a mesma leitura encontra, respectivamente, 5
páginas e 27 seções, 5 páginas e 26 seções e 7 páginas e 31 seções — e o
FastStore gerado a partir das três origens compila.

Fora das fixtures, o motor já foi rodado sobre código real de terceiros
(`npm run prova-real`, relatório em `docs/prova-real.md`): no Bagisto
(Laravel modular, 4.462 arquivos) ele lê 3.644 arquivos em ~1,1 s e
encontra 530 rotas, 259 models, 152 tabelas, 193 páginas, 491 seções e as
regras reais de promoção, cupom, frete e pagamento, com 19 perguntas para
humano e IR válida; no vercel/commerce (Next.js headless) encontra as 5
páginas reais, 76 seções e a integração Shopify Storefront API da origem.
O relatório registra também as perdas (PDP/PLP por slug sem URL, prefixo
admin dinâmico) e as invenções que a prova encontrou e corrigiu.

## Uso

Requer Node.js 20 ou superior.

```bash
npm install
npm run demo
```

A demo analisa a loja Laravel de exemplo, gera as saídas para Shopify, VTEX
e FastStore com o dump de exemplo, executa a importação contra o transporte
mock e prova que o FastStore gerado compila. `npm run demo:frontends` faz o
mesmo caminho de vitrine para as lojas de exemplo Next, Nuxt e Angular e
prova que o FastStore gerado das três origens compila.

```bash
# Fatia completa Laravel + Blade → FastStore, com dados reais do dump
npm run cli -- analyze fixtures/mini-loja-laravel --target faststore --dump fixtures/mini-loja-laravel/dump.sql --out demo-output-faststore

# Importação VTEX: dry-run por padrão, nada é chamado
npm run cli -- import --target vtex --ir demo-output-faststore/store-ir-v1.json

# Execução contra o transporte mock (teste/demo, sem rede)
npm run cli -- import --target vtex --ir demo-output-faststore/store-ir-v1.json --state demo-output-faststore/vtex/import-state.json --report demo-output-faststore/vtex/relatorio-importacao.md --execute --mock

# Execução real: credenciais só de variáveis de ambiente, nunca de arquivo
VTEX_ACCOUNT=minha-loja VTEX_APP_KEY=... VTEX_APP_TOKEN=... \
  npm run cli -- import --target vtex --ir demo-output-faststore/store-ir-v1.json --state estado-vtex.json --execute

# Prova de que o FastStore gerado compila
npm run verify:faststore

# Linguagem .rhe: validar, compilar para IR e descompilar de volta
npm run cli -- check examples/mini-loja.rhe
npm run cli -- compile examples/mini-loja.rhe --out store-ir.json
npm run cli -- decompile demo-output-faststore/store-ir-v1.json --out loja.rhe

# Outros destinos
npm run cli -- analyze /caminho/do/projeto --target shopify --out saida-shopify
npm run cli -- analyze /caminho/do/projeto --target vtex --out saida-vtex

# API HTTP local (127.0.0.1:3333)
npm run serve
```

A API expõe `GET /health` e `POST /analyze` com o caminho do projeto e o
destino desejado; no destino `faststore`, o campo opcional `dumpPath` aponta
para o dump MySQL local e a resposta traz a Store IR já com os dados.

## Arquitetura

![Arquitetura do motor: leitores de origem, Store IR no meio com a linguagem .rhe, geradores de destino](docs/assets/arquitetura.svg)

O desenho é a arquitetura do motor, com o estado de cada peça dito na
legenda: verde é construído e provado por teste, âmbar está em construção e
cinza é desenho da arquitetura ainda não construído — os leitores de
backend além de Laravel/PHP, por exemplo, entram pelo mesmo contrato de
leitor quando existirem, sem mudar o meio.

```text
src/
  readers/
    sdk.ts          contrato de leitor: capacidades, evidência, confiança
    laravel.ts      rotas, models, migrations, regras como intenção
    blade.ts        páginas, seções, tokens, interações, SEO
    react.ts        React/Next: app/pages router, componentes reaproveitáveis
    vue.ts          Vue/Nuxt: pages, SFCs, vue-router
    angular.ts      Angular: rotas, componentes, serviços
    frontend-shared.ts  especificação de experiência compartilhada
    mysql-dump.ts   dump MySQL: parser, mapeamento, máscaras de PII
    registry.ts     registro plugável de leitores
  store-ir-v1.ts    modelo intermediário e validação
  rhe/              linguagem .rhe: lexer, parser, compilador, descompilador
  analyzer.ts       inventário da loja de origem
  classifier.ts     destino de cada item encontrado
  generators/
    faststore.ts    páginas React, preview compilável, CMS, redirects, plano
    shopify.ts      CSV, redirects, seção Liquid
    vtex.ts         mapeamento de catálogo e app VTEX IO
  importers/
    vtex.ts         importador executável: mock, HTTP, estado retomável
  report.ts         relatório em português
  cli.ts · server.ts
```

O núcleo é TypeScript strict sobre Node, sem dependência de runtime. A
arquitetura é poliglota por fronteira: cada leitor e gerador usa a linguagem
da plataforma que ele lê ou escreve, e todos conversam apenas pela Store IR.
Os documentos de arquitetura em [`docs/`](docs/) detalham o desenho de
leitores e frontend.

## Segurança por desenho

- O código da loja é **lido, nunca executado**.
- Arquivos `.env` **nunca são lidos** — segredo de cliente não entra no
  motor, no relatório nem nos artefatos.
- `vendor/`, `node_modules/`, `.git/`, builds e caches ficam fora da leitura,
  com limites de quantidade e tamanho de arquivo.
- Integrações são identificadas por nome de configuração e dependência,
  sem capturar valor de credencial.
- O relatório traz o nome do projeto, nunca o caminho absoluto da máquina.
- O dump é **parseado, nunca executado**, com limites de tamanho e linhas;
  colunas de senha, hash e token são descartadas na leitura e os valores
  nunca aparecem em IR, relatório ou artefato. E-mail e documento de cliente
  são mascarados em relatório e log — o JSON da IR com dados contém esses
  campos para a importação e deve ser tratado como arquivo sensível.
- Credencial VTEX só entra por variável de ambiente: sem ela, a execução
  real é recusada com explicação. Nada de chave em arquivo, estado ou log.
- Toda escrita é idempotente, retomável e auditável pelo mapa de IDs e pelo
  estado persistido da importação.

## Testes

```bash
npm run typecheck
npm test
```

A suíte cobre o contrato de leitores, a leitura Laravel, Blade, React/Next,
Vue/Nuxt e Angular com evidência, ambiguidade virando pergunta e segredo de
`.env` fora de IR e artefatos nas três origens novas, a validação da Store IR, o parser de dump com escapes e limites,
o mapeamento ambíguo virando pergunta, senha/hash fora de qualquer artefato,
o importador idempotente e retomável contra o mock, a recusa de execução
real sem credencial de ambiente, o FastStore gerado compilando e
renderizando produto real, os geradores Shopify e VTEX, redirects, a API,
a garantia de que segredo de `.env` não vaza e a linguagem `.rhe` —
exemplo compilando, ida e volta idêntica sobre a IR analisada com dados,
erros de sintaxe e tipos com linha:coluna e os comandos
compile/decompile/check. **53/53 testes verdes.**

## Documentação

A documentação completa, em português, vive em [`docs/`](docs/README.md),
com índice e ordem de leitura por perfil:

- [Primeiros passos](docs/primeiros-passos.md) — instalação, demos e a
  primeira análise passo a passo.
- [Arquitetura](docs/arquitetura.md) — o desenho do motor, decisões e o
  estado honesto de cada peça.
- [Store IR](docs/store-ir.md) — o modelo intermediário campo a campo,
  classificações, evidência, confiança e validação.
- [Linguagem `.rhe`](docs/linguagem-rhe.md) — referência completa da
  linguagem declarativa: gramática, blocos, condições tipadas, efeitos,
  catálogo de erros, compilador e descompilador.
- [Leitores](docs/leitores.md) — como cada origem é lida (Laravel, Blade,
  React/Next, Vue/Nuxt, Angular, dump MySQL) e o guia para escrever um
  leitor novo pelo SDK.
- [Geradores e importador](docs/geradores-e-importador.md) — FastStore,
  Shopify, VTEX IO e o importador VTEX executável, com o que já foi
  conferido e o que ainda falta validar em conta real.
- [CLI e API](docs/cli-e-api.md) — comandos, flags, exit codes e a API HTTP
  local.
- [Segurança e privacidade](docs/seguranca-e-privacidade.md) — garantias
  por desenho e arquivos sensíveis.
- [Guia de migração](docs/guia-de-migracao.md) — o fluxo ponta a ponta de
  uma migração assistida, com checklist por fase.
- [Prova real](docs/prova-real.md) — o motor em código real de terceiros,
  com números medidos e limites.
- [Perguntas frequentes](docs/perguntas-frequentes.md) — respostas diretas
  sobre o que a Sto**rhe** é e o que ela não promete.

Quer contribuir? Comece pelo [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Licença

MIT — © 2026 Rhenan Silverio Teixeira. Use, copie, modifique e construa em
cima, mantendo o aviso de copyright.
