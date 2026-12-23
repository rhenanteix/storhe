# Arquitetura da Sto**rhe**

Este documento descreve a arquitetura da Sto**rhe** como ela está construída
hoje no código, e separa com rótulo explícito o que é desenho ainda não
construído. A regra aqui é a mesma do motor: nada é afirmado sem evidência.
Quando uma peça aparece como **desenho**, ela existe no diagrama e no plano,
não no código executável — e este texto diz isso na hora, sem transformar
desenho em promessa.

Para o caminho prático de uso, veja [primeiros-passos.md](primeiros-passos.md)
e [cli-e-api.md](cli-e-api.md). Para o modelo que fica no meio do motor, veja
[store-ir.md](store-ir.md) e [linguagem-rhe.md](linguagem-rhe.md). O índice
geral da documentação está em [README.md](README.md).

## O que a Sto**rhe** é — e o que ela não é

A Sto**rhe** é um **motor de migração de ecommerce**, organizado como um
compilador: leitores de origem traduzem uma loja sob medida para uma
representação intermediária única (a **Store IR**), e geradores de destino
produzem a loja nova a partir dessa representação. Ela lê código, banco de
dados, regras de negócio, vitrine, integrações e URLs da loja antiga, entende
o que cada parte faz — com evidência `arquivo:linha` e confiança por item — e
gera os artefatos da migração: dados mapeados, páginas e seções, tema,
redirects, plano de importação e relatório de paridade.

Ela **não é um CMS** e não opera a loja no dia a dia. Quem opera é a
plataforma de destino (VTEX/FastStore, Shopify e, no desenho, outras). O
motor só lê, traduz, gera e ajuda a validar a mudança. Também não é uma
coleção de conversores artesanais par a par: sem a representação do meio,
cada combinação origem→destino exigiria um conversor próprio. Com ela, cada
plataforma nova precisa só de um leitor **ou** de um gerador, nunca dos dois
lados de todas as outras.

```text
leitores de origem  →  Store IR  →  geradores de destino
(backend, frontend,    (modelo       (FastStore, Shopify,
 dados)                 da loja)      VTEX IO)
```

## O desenho em uma imagem

![Arquitetura do motor: leitores de origem, Store IR no meio com a linguagem .rhe, geradores de destino](assets/arquitetura.svg)

O diagrama em [`assets/arquitetura.svg`](assets/arquitetura.svg) é a
arquitetura do motor com o estado de cada peça dito na legenda:

| Cor | Significado |
| --- | --- |
| Verde | Construído e provado por teste |
| Âmbar | Em construção |
| Cinza | Desenhado na arquitetura, ainda não construído |

A legenda é parte do contrato de honestidade do projeto: peça cinza não é
recurso, é lugar reservado no desenho. Os leitores de backend além de
Laravel/PHP, por exemplo, aparecem no diagrama porque entram pelo mesmo
contrato de leitor quando existirem — sem mudar o meio. A tabela de estado
honesto, mais abaixo, lista peça por peça o que é fato e o que é desenho.

## Uma loja tem três dimensões independentes

Um ecommerce não é "feito em X". Ele é a combinação de três coisas que variam
separadas, e o motor trata cada uma com a peça certa:

| Dimensão | O que ela guarda | Quem lê hoje (construído) | Desenho (não construído) |
| --- | --- | --- | --- |
| **Backend e regras** | Rotas, models, controllers/services, regras de desconto, frete, fidelidade, pagamento, integrações | Leitor Laravel (`laravel-ts`) | PHP além de Laravel (Symfony, WooCommerce, Magento), JS/TS de backend (Node, NestJS, Next API), Python (Django, Saleor), Ruby (Rails, Spree), Java (Spring), C# (.NET), Go |
| **Frontend e vitrine** | Páginas, seções, conteúdo, interações, tokens visuais, SEO, analytics | Leitores Blade, React/Next, Vue/Nuxt e Angular | Outras vitrines (Twig, ERB, Svelte, jQuery + templates, tema de plataforma) entram pelo mesmo contrato |
| **Dados** | Catálogo, clientes, pedidos, cupons, preços, estoque — os valores reais do banco | Leitor de dump MySQL (`mysql-dump-ts`, via `--dump`) | Postgres, MongoDB, SQL Server, APIs, CSV, ERP |

Exemplo: Laravel + Vue + MySQL e Django + React + Postgres são lojas
diferentes nas três dimensões, mas produzem a **mesma Store IR**. É isso que
evita um conversor artesanal para cada combinação. Hoje, das combinações do
desenho, as construídas e provadas são as que a tabela acima marca como
construídas; o resto é arquitetura esperando leitor.

O detalhe de cada leitor — o que ele extrai, como detecta a tecnologia e onde
estão os limites — está em [leitores.md](leitores.md).

## Os dois pipelines que existem no código

O motor tem hoje dois caminhos de análise, e é importante não confundir os
dois: eles usam representações de versões diferentes e entregam coisas
diferentes.

### Pipeline da fatia vertical: scanner → leitores → Store IR v1 → geradores → importador

É o caminho completo, acionado por `--target faststore`
(`src/faststore-slice.ts`):

```text
scanner seguro
  → leitores plugáveis pelo SDK (registro padrão)
  → [dump MySQL opcional, com --dump]
  → Store IR v1 validada (store-ir/v1)
  → gerador FastStore (páginas/seções TSX, tokens, CMS, redirects,
    plano de importação, relatório de paridade, loja.rhe, store-ir-v1.json)
  → importador VTEX executável, a partir da IR com dados
    (dry-run por padrão; --execute --mock ou --execute real)
```

Passo a passo, como o código faz:

1. **Scanner seguro** (`src/scanner.ts`) coleta os arquivos legíveis do
   projeto com limites de quantidade e tamanho, ignorando `vendor/`,
   `node_modules/`, `.git/`, builds e caches — e **nunca lendo `.env`**. O
   código da loja é lido como texto, nunca executado.
2. **Leitores** (`src/readers/`) rodam pelo registro plugável: cada leitor
   declara se se aplica ao projeto (`supports`) e devolve um fragmento da
   Store IR com evidência e confiança. O registro padrão
   (`src/readers/registry.ts`) monta a IR fundindo os fragmentos, ligando
   página↔rota pelo controller que retorna a view, montando SEO, mapa de
   IDs e perguntas.
3. **Dump MySQL opcional**: com `--dump caminho.sql`, o leitor de dump
   parseia `CREATE TABLE` + `INSERT` sem executar SQL, mapeia tabelas para
   entidades com confiança, descarta colunas sensíveis na leitura e popula a
   IR com os dados reais. Sem dump, a IR descreve a loja pelo código; com
   dump, ela também carrega os valores.
4. **Validação da IR** (`validateStoreIrV1` em `src/store-ir-v1.ts`): seção
   órfã, regra sem evidência, confiança baixa sem pergunta, ID duplicado no
   mapa e chave sensível nos dados reprovam a geração antes de qualquer
   artefato nascer errado. Se a IR é inválida, o gerador não roda e o erro
   diz o porquê.
5. **Gerador FastStore** (`src/generators/faststore.ts`) consome só a IR e
   emite os artefatos de destino, incluindo o `loja.rhe` legível e o
   `store-ir-v1.json` completo.
6. **Importador VTEX** (`src/importers/vtex.ts`) executa a importação a
   partir da IR com dados, em ordem de dependência, idempotente e retomável.
   Detalhe completo em
   [geradores-e-importador.md](geradores-e-importador.md).

### Pipeline v0: analyzer/classifier → Shopify/VTEX

É o caminho de diagnóstico original, acionado por `--target shopify` e
`--target vtex` (`src/analyze.ts`):

```text
scanner seguro
  → analyzer (inventário da loja: stack, entidades, rotas, views, regras,
    integrações, unidades de código)
  → Store IR v0 (store-ir/v0, em src/types.ts)
  → classificador (destino de cada item + esforço heurístico rotulado)
  → gerador Shopify ou VTEX IO (artefatos de partida)
  → plano (plano-migracao.json) + relatório (relatorio-migracao.md)
```

A v0 continua valendo para o diagnóstico Shopify/VTEX: inventaria a loja,
classifica cada item pelo destino que ele merece e gera artefatos de partida
(CSV, redirects, seção Liquid, mapeamento de catálogo, manifest). O que ela
não faz: não usa o SDK de leitores, não lê dump de banco (`--dump` só alimenta
a fatia FastStore; a CLI recusa a combinação) e não chama API nenhuma dos
destinos. A estimativa de esforço que ela produz é heurística determinística
para triagem, rotulada no próprio plano como "não é orçamento".

### Como cada item é classificado

Nos dois pipelines, a pergunta central é a mesma: para onde vai cada coisa
que a loja antiga tem?

| Destino | Significado |
| --- | --- |
| **Nativo** | A plataforma de destino já faz isso; usa-se o dela (busca, carrinho, checkout, login) |
| **Migra como dado** | Catálogo, clientes, pedidos, cupons, conteúdo |
| **Gera tema/seção** | A vitrine renasce como componente do destino |
| **Gera app** | Regra sem equivalente nativo vira extensão da plataforma |
| **Reescreve com decisão** | Item crítico ou ambíguo para em portão humano |
| **Descarta** | Carrinho, checkout e admin próprios não atravessam: o destino tem os dele |

Na IR v1, as seções da vitrine carregam a classificação equivalente
(`native`, `generated-section`, `custom-component`, `content`, `discard`),
sempre com o motivo (`rationale`) e a confiança ao lado.

## O SDK de leitores como contrato

Todo leitor é um plugin com o mesmo contrato (`src/readers/sdk.ts`),
independente da linguagem em que ele próprio é escrito:

1. **Declara capacidades** — dimensão (backend/frontend/dados), tecnologia,
   o que extrai e a profundidade honesta da leitura (`heuristica-textual`,
   `ast-nativa` ou `schema-real`).
2. **Recebe** os arquivos já escaneados com segurança: sem `.env`, sem
   executar código do cliente.
3. **Devolve um fragmento de Store IR** — rotas, models, tabelas, regras,
   páginas, seções, tokens, integrações, perguntas — cada item com
   **evidência** (`arquivo:linha`) e **confiança** entre 0 e 1.
4. **Nunca decide sozinho** item crítico: confiança baixa vira pergunta para
   humano, não chute silencioso.

O registro (`ReaderRegistry`) recusa leitor com `id` duplicado e leitor sem
capacidade declarada. Origem nova entra registrando um `StoreReader` — o
núcleo, a IR e os geradores não mudam. O contrato completo, com exemplo de
código, está em [leitores.md](leitores.md#como-escrever-um-leitor-novo).

## A linguagem `.rhe` no meio: revisão humana

A Store IR em JSON é ótima para máquina e ruim para humano revisar. Por isso
ela tem forma legível: a **linguagem `.rhe`**, declarativa como Terraform ou
schema do Prisma, com extensão própria. Toda análise da fatia FastStore emite
o `loja.rhe` da loja (sem dados de clientes/pedidos); o compilador transforma
`.rhe` em Store IR JSON com checagem de tipos nas condições e erros em
português com linha e coluna; e qualquer IR descompila de volta para `.rhe`
canônico — ida e volta idêntica, provada por teste.

É nesse meio que a revisão humana acontece: o motor aponta a incerteza como
pergunta, o humano decide editando a especificação (uma regra, um redirect
declarado — que vence a heurística do gerador), recompila e gera de novo a
partir da IR compilada. Sintaxe completa em
[linguagem-rhe.md](linguagem-rhe.md).

## Núcleo e poliglota por fronteira

O núcleo construído é **TypeScript strict sobre Node.js ≥ 20, com zero
dependência de runtime** — o `package.json` não declara `dependencies`, só
`devDependencies` (TypeScript e tipos/React para compilar e verificar o
preview gerado). A API HTTP local é Node puro, sem framework, escutando só em
`127.0.0.1` por padrão.

A arquitetura é **poliglota por fronteira**: cada leitor e gerador usa a
linguagem da plataforma que ele lê ou escreve, e todos conversam apenas pela
Store IR. A regra de ouro do desenho é que linguagem nova só entra quando ela
lê ou gera algo que a atual lê ou gera mal — poliglota por vaidade vira custo;
poliglota por fronteira (origem/destino) vira precisão.

Estado honesto dessa decisão: **hoje todos os leitores são TypeScript
determinístico** (heurística textual estruturada, sem LLM e sem AST completo
da linguagem de origem). O **worker PHP com AST** (`nikic/php-parser`, processo
isolado que recebe os arquivos e devolve o fragmento em JSON) é **desenho**:
o contrato do SDK já o comporta sem tocar no núcleo, mas ele não existe no
código. Enquanto isso, cada item carrega evidência e confiança, e regra
profunda vira intenção com pergunta em vez de lógica executável inventada.

## Decisões e porquês

- **Não traduzir linha a linha.** Blade não vira React linha a linha, nem
  regra PHP vira código do destino linha a linha — isso gera código feio e
  frágil e carrega os defeitos da origem. O leitor extrai a *especificação*
  (páginas, seções, conteúdo, interações, tokens; regra como intenção
  condição → efeito) e o gerador constrói a vitrine e o destino do jeito
  certo na plataforma nova.
- **Checkout, admin e carrinho próprios são descartados.** O destino já tem
  os dele, melhores e mantidos por ele. O que tem valor é o dado, a vitrine e
  a regra que diferencia a loja. Senhas também não migram: o cliente redefine
  no primeiro acesso.
- **Evidência + confiança em tudo.** Cada conclusão aponta o arquivo e a
  linha de onde veio e diz o quanto o motor confia nela. Sem isso, o
  relatório seria opinião; com isso, é inventário auditável. A validação da
  IR reprova item sem evidência.
- **Pergunta em vez de chute.** Ambiguidade real — tabela que pode ser duas
  entidades, rota dinâmica sem entidade reconhecível, service sem sinal de
  regra, seção sem correspondência óbvia — vira pergunta para humano com a
  evidência ao lado. Em escala (loja modular com centenas de itens), as
  perguntas de baixa confiança são agrupadas em lote com exemplos, para o
  relatório continuar legível sem esconder o resíduo.
- **Paridade provada em vez de zero erro.** Nenhuma migração séria promete
  zero erro. O que o motor entrega é o plano de conferência antes da virada:
  dry-run, reconciliação de contagens e somas, replay de pedidos históricos,
  redirects testados, perguntas pendentes listadas. O relatório de paridade
  gerado (`relatorio-paridade.md`) é esse documento; um **validador de
  paridade executável** que rode essas conferências sozinho **ainda não
  existe** — hoje o relatório existe e a conferência é assistida.
- **Declarativo sem loops.** A linguagem `.rhe` não tem loops nem funções por
  desenho: a loja se descreve, quem executa é o motor. Isso mantém tudo
  analisável estaticamente, que é o que permite validar antes de gerar.
- **Segurança por desenho.** Código do cliente é lido, nunca executado;
  `.env` nunca é lido; integrações são identificadas por nome de configuração
  e dependência, sem capturar valor de credencial; dump é parseado, nunca
  executado, com colunas sensíveis descartadas na leitura; credencial de
  destino só entra por variável de ambiente. Detalhe em
  [seguranca-e-privacidade.md](seguranca-e-privacidade.md).

## Mapa do código

```text
src/
  scanner.ts          scanner seguro: limites, pastas ignoradas, .env fora
  readers/
    sdk.ts            contrato de leitor: capacidades, evidência, confiança
    registry.ts       registro padrão + montagem da Store IR v1
    laravel.ts        rotas, models, migrations, regras como intenção
    blade.ts          páginas, seções, tokens, interações, SEO
    react.ts          React/Next: app/pages router, React Router, reuso
    vue.ts            Vue/Nuxt: pages, SFCs, vue-router
    angular.ts        Angular: rotas, componentes, serviços
    frontend-shared.ts  especificação de experiência compartilhada
    mysql-dump.ts     dump MySQL: parser, mapeamento, máscaras de PII
  store-ir-v1.ts      modelo intermediário v1 e validação
  types.ts            Store IR v0 (diagnóstico Shopify/VTEX)
  rhe/                linguagem .rhe: parser, compilador, descompilador
  analyzer.ts         inventário da loja de origem (pipeline v0)
  classifier.ts       destino de cada item inventariado (pipeline v0)
  analyze.ts          pipeline v0: analyzer → classificador → gerador
  faststore-slice.ts  fatia vertical: leitores → IR v1 → FastStore
  generators/
    faststore.ts      páginas React, preview compilável, CMS, redirects, plano
    shopify.ts        CSV, redirects, seção Liquid, mapa JSON
    vtex.ts           mapeamento de catálogo e app VTEX IO
    shared.ts         CSV e mapeamento heurístico de URL compartilhados
  importers/
    vtex.ts           importador executável: mock, HTTP, estado retomável
  report.ts           relatório do pipeline v0 em português
  cli.ts · server.ts  CLI e API HTTP local (127.0.0.1)
```

## Estado honesto por peça

| Peça | Estado |
| --- | --- |
| Leitor Laravel (backend + migrations) | **Construído e provado** — heurística textual em TypeScript, sem AST PHP |
| Leitor Blade + CSS/Tailwind | **Construído e provado** |
| Leitor React/Next | **Construído e provado** — app router, pages router e React Router |
| Leitor Vue/Nuxt | **Construído e provado** — pages, SFCs e vue-router |
| Leitor Angular | **Construído e provado** — rotas, componentes e serviços |
| Leitor de dump MySQL | **Construído e provado** — parser sem executar SQL, mapeamento PT/EN |
| Backend PHP além de Laravel (Symfony, WooCommerce, Magento) | **Desenho** — aparece no SVG, sem leitor no código |
| Backend JS/TS (Node, NestJS, Next API) | **Desenho** |
| Python (Django, Saleor), Ruby (Rails, Spree), Java (Spring), C# (.NET), Go | **Desenho** |
| Dados além de MySQL (Postgres, MongoDB, APIs, ERP) | **Desenho** |
| Worker PHP com AST (`nikic/php-parser`) | **Desenho** — contrato pronto, processo não construído |
| Passada universal com tree-sitter | **Desenho** — descrita no documento de arquitetura de leitores, sem código |
| Store IR v1 + validação automática | **Construído e provado** |
| Linguagem `.rhe` (compila/descompila/check) | **Construído e provado** — ida e volta idêntica por teste |
| Gerador FastStore (TSX, preview, CMS, redirects, plano) | **Construído e provado** — preview compila e renderiza isolado; não é o starter oficial nem prova com conta |
| Gerador Shopify (CSV, redirects, Liquid, mapa) | **Construído** — artefatos de partida, não chama a API |
| Gerador VTEX IO (mapeamento, redirects, manifest, interfaces) | **Construído** — artefatos de partida, não chama a API |
| Importador VTEX executável | **Construído e provado contra mock** — payloads conferidos na documentação oficial, **não validados contra conta real** |
| Geradores WooCommerce, Magento, Nuvemshop | **Desenho** — aparecem no SVG, sem gerador no código |
| Relatório de paridade | **Construído** — gerado a cada análise da fatia FastStore |
| Validador de paridade executável | **Não existe ainda** — o relatório existe; a conferência executável é desenho |
| CLI + API HTTP local | **Construído** — API em `127.0.0.1`, caminho local |
| Casca SaaS (autenticação, fila de jobs, sandbox de leitura, cobrança por migração) | **Desenho** — hoje é CLI + API local, sem tenants nem cobrança |

## Prova em código real, resumida

Fora das fixtures, o motor já rodou sobre duas lojas open source reais
clonadas fora do repositório — o Bagisto (Laravel modular) e o
vercel/commerce (Next.js headless) — sem executar código de terceiros. A
leitura encontrou as rotas, models, páginas, seções e regras reais das duas
lojas, com IR válida, e a prova registrou também as perdas (PDP/PLP por slug
sem URL própria, prefixo admin dinâmico) e as invenções que ela encontrou e
que foram corrigidas. Os números medidos, os acertos amostrados, as perdas e
o checklist do que falta para a prova final em conta VTEX real estão em
[prova-real.md](prova-real.md) — este documento não reescreve aqueles números.

## Para onde ir daqui

- [primeiros-passos.md](primeiros-passos.md) — rodar a demo e a primeira análise
- [leitores.md](leitores.md) — scanner, cada leitor em detalhe e como escrever um novo
- [geradores-e-importador.md](geradores-e-importador.md) — FastStore, Shopify, VTEX IO e o importador executável
- [store-ir.md](store-ir.md) — o modelo do meio, campo a campo
- [linguagem-rhe.md](linguagem-rhe.md) — a IR legível e editável
- [guia-de-migracao.md](guia-de-migracao.md) — o passo a passo de uma migração
- [seguranca-e-privacidade.md](seguranca-e-privacidade.md) — o que nunca é lido, executado ou vazado
- [perguntas-frequentes.md](perguntas-frequentes.md) — dúvidas comuns
- [README.md](README.md) — índice da documentação
