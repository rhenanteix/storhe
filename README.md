# Sto**rhe**

**Sua loja, em qualquer plataforma. Sem perder o que ela sabe fazer.**

> O nome junta *store* (loja) com **rhe**, de **Rhe**nan — e o **rhe** vai
> sempre em negrito, em qualquer lugar onde a marca aparecer escrita.

Motor de migração de ecommerce que lê uma loja sob medida completa — código em
Laravel/PHP, JavaScript/TypeScript e o schema do banco — e gera o plano de
migração para **Shopify** ou **VTEX IO/FastStore**: o que migra como dado, o
que é recriado no tema, o que vira app/função, o que o destino já tem nativo
e o que é descartado. Com evidência (arquivo de origem) em cada item.

## Isto NÃO é um CMS

É um **motor de migração**, parecido com um compilador/tradutor:

```text
leitores de origem  →  Store IR versionada  →  geradores de destino
(Laravel, JS/TS,        (representação           (Shopify, VTEX,
 depois Woo,             intermediária da         depois Woo,
 Nuvemshop, Magento)     loja: store-ir/v0)       Nuvemshop, Magento)
```

- **CMS/plataforma** (Shopify, VTEX, WooCommerce) opera a loja no dia a dia:
  catálogo, checkout, pedidos, painel. Isso é trabalho deles.
- **Nosso motor** só faz a mudança de plataforma: **lê** a origem, **traduz**
  para a Store IR, **gera** os artefatos do destino e (no roadmap) **valida**
  se a loja nova se comporta como a antiga.
- A "linguagem" do produto é a **Store IR**: a especificação interna,
  versionada (`store-ir/v0`), que descreve a loja independente de plataforma
  — produtos, variantes, páginas, regras de negócio, integrações e URLs.
  Não é uma nova linguagem de programação pública; é o formato intermediário
  que evita um conversor para cada par origem→destino. Cada plataforma nova
  precisa só de um leitor **ou** de um gerador.

Princípio central: **não traduzimos código linha a linha.** Carrinho,
checkout, admin e pedidos próprios morrem na migração — o destino já tem os
seus, mantidos por ele. O valor está no dado, na vitrine e na regra de
negócio que diferencia a loja (desconto customizado, frete próprio, preço
B2B, fidelidade, integrações).

## O que o MVP faz (v0, determinístico, sem LLM e sem chaves)

1. **Analisa uma pasta local** de projeto via CLI ou API HTTP.
2. **Detecta a stack**: `composer.json`/Laravel/PHP, `package.json` JS/TS e
   frameworks (React, Vue, Next.js etc.).
3. **Inventaria com evidência**: entidades (models/migrations/schema SQL),
   rotas e URLs de SEO, views Blade/React/Vue, controllers/services, regras
   de negócio (desconto, cupom, frete, preço, pagamento, imposto, estoque,
   fidelidade, assinatura, B2B) e integrações (por dependências e nomes de
   arquivos de serviço/config — nunca por valores de configuração).
4. **Classifica cada item**: `native` | `migrate-data` | `generate-theme` |
   `generate-app` | `manual-rewrite` | `discard`, com confiança, esforço
   heurístico rotulado como estimativa e justificativa em pt-BR.
5. **Gera artefatos de partida**:
   - Shopify: template CSV de produtos, CSV de redirects 301, esqueleto de
     seção Liquid e mapa entidade→recurso Shopify (JSON).
   - VTEX: mapeamento de catálogo (JSON), redirects (JSON), esqueleto de
     `manifest.json` de app VTEX IO e interfaces de storefront.
6. **Entrega** o plano em JSON (Store IR + classificações + artefatos) e um
   relatório Markdown em pt-BR.

## O que o MVP ainda NÃO faz

- **Não importa via API real** da Shopify/VTEX — gera os arquivos de partida
  para revisão e importação assistida.
- **Não executa código do cliente** e **nunca lê `.env`** nem segredos
  (ignora `.env*`, `vendor/`, `node_modules/`, `.git/`, builds e caches;
  limita a 2.000 arquivos e 512 KB por arquivo).
- **Não garante paridade** de regra de negócio: desconto, frete e preço
  precisam de testes contra pedidos reais da loja antiga.
- Redirects, confiança e esforço são **heurísticas de triagem**, não
  orçamento nem promessa. Revisão humana é obrigatória.
- A API analisa **caminho local** e escuta só em `127.0.0.1`. Antes de expor
  publicamente, a entrada precisa virar upload/clone isolado em worker com
  sandbox (ver roadmap).

## Como rodar

Requer Node.js ≥ 20. Sem dependências de runtime (só `typescript` e
`@types/node` para desenvolver).

```bash
npm install

# Demo com a mini loja Laravel fictícia incluída (gera demo-output/ e demo-output-vtex/)
npm run demo

# Analisar um projeto seu
npm run cli -- analyze /caminho/do/projeto --target shopify --out saida-shopify
npm run cli -- analyze /caminho/do/projeto --target vtex    --out saida-vtex
# Sem --out, o relatório Markdown vai para o terminal.

# API HTTP local (GET /health, POST /analyze)
npm run serve            # http://127.0.0.1:3333
curl -X POST http://127.0.0.1:3333/analyze \
  -H 'content-type: application/json' \
  -d '{"path":"fixtures/mini-loja-laravel","target":"shopify"}'

# Qualidade
npm run typecheck
npm test                 # build + testes (node:test)
```

A fixture de exemplo fica em `fixtures/mini-loja-laravel/` (loja fictícia:
produtos, clientes, pedidos, cupons, frete e desconto customizados,
fidelidade, Mercado Pago, checkout/admin próprios para serem descartados).

## Arquitetura

```text
src/
  scanner.ts            lê a pasta com segurança (ignora .env/vendor/…, limites)
  analyzer.ts           leitor de origem: stack, entidades, rotas, views,
                        regras, integrações → inventário da Store IR
  types.ts              Store IR versionada (store-ir/v0) e tipos do plano
  classifier.ts         decide o destino de cada item (nativo/dado/tema/
                        app/manual/descartar) com confiança e esforço
  generators/
    shopify.ts          CSV de produtos, redirects, seção Liquid, mapa
    vtex.ts             mapeamento de catálogo, redirects, app VTEX IO
    shared.ts           CSV e mapeamento de URLs compartilhados
  report.ts             relatório Markdown em pt-BR
  analyze.ts            pipeline: leitor → Store IR → classificador → gerador
  server.ts             API HTTP (Node puro, 2 rotas)
  cli.ts                CLI analyze/serve
tests/mvp.test.ts       análise, classificação, geradores, API, segredo, limites
fixtures/               mini loja Laravel fictícia para demo/testes
```

Sem framework HTTP nesta v0 de propósito: são duas rotas e framework seria
peso sem retorno. Se a API crescer (auth, upload, webhooks), o caminho
natural é Fastify, mantendo o núcleo (analyzer/classifier/generators)
intacto — ele não conhece HTTP nem CLI.

## Por que TypeScript/Node escala aqui

O gargalo deste produto não é CPU de um servidor: é **ler muitos projetos
em paralelo, com segurança, e falar com muitas APIs** (Shopify, VTEX, ERP,
gateway). TypeScript/Node encaixa porque:

- **Workers stateless horizontais**: cada análise é uma tarefa isolada e sem
  estado; escala-se adicionando workers atrás de uma fila, não máquinas
  maiores. A API só recebe e enfileira; quem lê código é worker descartável.
- **I/O assíncrono** combina com o trabalho real: baixar repo, ler arquivos,
  chamar APIs de destino com rate limit, importar em lotes com retomada.
- **Tipagem forte na Store IR**: a IR é o contrato entre leitores e
  geradores; TypeScript strict pega quebra de contrato em tempo de build,
  que é exatamente onde um "compilador" precisa de rigor.
- **Ecossistema**: parsers (tree-sitter), SDKs de Shopify/VTEX e ferramentas
  de AST são fortes em JS/TS.

Desenho de produção (próximo passo, **ainda não implementado** — não há fila
simulada neste MVP):

```text
API (auth, upload/clone do repo)
  → fila (Postgres + pg-boss) → workers de análise em sandbox
  → Store IR + artefatos em object storage (S3)
  → importadores Shopify/VTEX com dry-run, idempotência e reconciliação
  → validador de paridade (preço/frete/desconto: loja nova × antiga)
```

Sidecar em Python ou PHP só se um parser específico exigir (ex.: AST de PHP
muito profunda); a orquestração continua em Node.

## Roadmap curto

1. **Validação comercial**: rodar o diagnóstico em 3–5 lojas/agências reais e
   medir se o relatório ajuda a orçar a migração (é o produto vendável
   primeiro, antes do conversor completo).
2. **Leitores melhores**: tree-sitter para PHP/Blade/TS, leitura de schema
   real do banco (dump), detecção de variantes/atributos e de URLs pelo
   sitemap/analytics.
3. **Importação real assistida**: Shopify Admin API e APIs VTEX com dry-run,
   idempotência, retomada e relatório de divergências.
4. **Validador de paridade**: repetir pedidos históricos na loja nova e
   comparar preço, desconto e frete centavo a centavo.
5. **Novos pares via Store IR**: WooCommerce, Nuvemshop e Magento como
   leitores/geradores adicionais, sem tocar nos existentes.
6. **Produção**: auth, upload/clone isolado, fila com workers em sandbox,
   storage de artefatos, cobrança por migração.

## Segurança

- Nunca lê `.env*`; segredo do cliente não entra no processo.
- Nunca executa código analisado; só lê texto, com limites de quantidade e
  tamanho de arquivo.
- O plano JSON traz só o **nome da pasta** do projeto, não o caminho absoluto
  da máquina do cliente.
- Credenciais de Shopify/VTEX/gateway são do cliente e, quando a importação
  real existir, devem ficar em cofre de segredos — nunca no código nem no
  relatório.

## Licença

MIT © 2026 Rhenan Silverio Teixeira. Veja [LICENSE](LICENSE).
