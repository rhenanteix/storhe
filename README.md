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
  <img alt="18 testes" src="https://img.shields.io/badge/testes-18%2F18-0f766e">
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

## O que ela entrega

Rodando sobre um projeto Laravel com vitrine Blade, a Sto**rhe** produz:

- **Diagnóstico completo** da loja: stack, rotas, models, tabelas, regras,
  integrações, páginas e seções — cada item com evidência e confiança.
- **Store IR v1** validada, pronta para revisão e para alimentar qualquer
  gerador.
- **Vitrine FastStore gerada**: páginas e seções em React/TSX, tema com os
  tokens visuais extraídos da loja original, conteúdo estruturado para o
  Headless CMS.
- **Redirects 301** de cada URL antiga para o endereço novo, protegendo o
  SEO acumulado.
- **Plano de importação VTEX** em ordem segura — categorias, produtos, SKUs,
  preços, estoque, clientes, pedidos, cupons — idempotente pelo mapa de IDs:
  rodar duas vezes produz o mesmo plano, sem duplicar nada.
- **Artefatos Shopify e VTEX IO**: CSV de produtos e redirects, seção Liquid,
  mapeamento de catálogo, manifest de app e interfaces de storefront.
- **Relatório de paridade**: o que conferir antes da virada, divergências
  conhecidas e perguntas pendentes. Migração boa não promete zero erro;
  ela **prova paridade antes de virar a chave**.

Na loja de exemplo que acompanha o repositório, a leitura encontra 15 rotas,
6 models, 5 tabelas, 7 regras de negócio como intenção, 6 páginas e 23
seções de vitrine, e gera 22 artefatos de destino — com 1 pergunta para
humano, exatamente onde a loja guarda uma decisão que código nenhum deveria
tomar sozinho.

## Uso

Requer Node.js 20 ou superior.

```bash
npm install
npm run demo
```

A demo analisa a loja Laravel de exemplo e gera as saídas para Shopify,
VTEX e FastStore.

```bash
# Fatia completa Laravel + Blade → FastStore
npm run cli -- analyze fixtures/mini-loja-laravel --target faststore --out demo-output-faststore

# Outros destinos
npm run cli -- analyze /caminho/do/projeto --target shopify --out saida-shopify
npm run cli -- analyze /caminho/do/projeto --target vtex --out saida-vtex

# API HTTP local (127.0.0.1:3333)
npm run serve
```

A API expõe `GET /health` e `POST /analyze` com o caminho do projeto e o
destino desejado.

## Arquitetura

```text
src/
  readers/
    sdk.ts          contrato de leitor: capacidades, evidência, confiança
    laravel.ts      rotas, models, migrations, regras como intenção
    blade.ts        páginas, seções, tokens, interações, SEO
    registry.ts     registro plugável de leitores
  store-ir-v1.ts    modelo intermediário e validação
  analyzer.ts       inventário da loja de origem
  classifier.ts     destino de cada item encontrado
  generators/
    faststore.ts    páginas React, tema, CMS, redirects, plano VTEX
    shopify.ts      CSV, redirects, seção Liquid
    vtex.ts         mapeamento de catálogo e app VTEX IO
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
- Toda escrita planejada é idempotente, retomável e auditável pelo mapa de
  IDs.

## Testes

```bash
npm run typecheck
npm test
```

A suíte cobre o contrato de leitores, a leitura Laravel e Blade com
evidência, a validação da Store IR, os geradores FastStore, Shopify e VTEX,
redirects, idempotência do plano de importação, a API e a garantia de que
segredo de `.env` não vaza. **18/18 testes verdes.**

## Licença

MIT — © 2026 Rhenan Silverio Teixeira. Use, copie, modifique e construa em
cima, mantendo o aviso de copyright.
