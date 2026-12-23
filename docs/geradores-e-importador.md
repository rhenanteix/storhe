# Geradores e importador da Sto**rhe**

Gerador é a peça que produz o destino a partir da Store IR; importador é a
peça que escreve os dados no destino. Este documento descreve os três
geradores construídos (FastStore, Shopify e VTEX IO), o classificador do
pipeline v0 e o importador VTEX executável — incluindo, com o mesmo destaque,
o que cada um **não** faz.

A regra de honestidade aqui é simples: artefato gerado é artefato gerado,
plano é plano, dry-run é dry-run. Nada neste documento chama de "importado"
o que não foi importado. A visão de conjunto está em
[arquitetura.md](arquitetura.md) e o passo a passo de uso em
[guia-de-migracao.md](guia-de-migracao.md).

## Visão geral

| Peça | Consome | Produz | Chama API do destino? |
| --- | --- | --- | --- |
| Gerador FastStore (`src/generators/faststore.ts`) | Store IR v1 | Páginas/seções TSX, preview, tokens, CMS, redirects, plano de importação, paridade, `loja.rhe`, IR JSON | Não |
| Gerador Shopify (`src/generators/shopify.ts`) | Inventário v0 | CSV de produtos (template), redirects CSV, seção Liquid, mapa JSON | Não |
| Gerador VTEX IO (`src/generators/vtex.ts`) | Inventário v0 | Mapeamento de catálogo, redirects JSON, manifest, interfaces | Não |
| Importador VTEX (`src/importers/vtex.ts`) | Store IR v1 **com dados** (`--dump`) | Escrita recurso a recurso, estado retomável, relatório | Só com `--execute` sem `--mock`, e credenciais de ambiente |

Geradores de WooCommerce, Magento e Nuvemshop são **desenho** no diagrama de
arquitetura, sem código hoje.

## Gerador FastStore

Acionado por `analyze --target faststore`. Consome só a Store IR v1 validada
— se a IR é inválida, o gerador não roda. Não chama a API da VTEX: tudo é
artefato e plano rotulado, nunca "importado".

### Artefatos reais

| Artefato | O que é |
| --- | --- |
| `faststore/src/components/sections/<Nome>Section.tsx` | Uma seção React por seção da IR classificada `generated-section`, única por nome de componente. O cabeçalho do arquivo cita a seção de origem, a classificação com o motivo e a evidência `arquivo:linha`. Vitrine/grade vira grade de produtos com preço em BRL; newsletter vira formulário com aviso de ligar ao provedor real e consentimento (LGPD); FAQ vira `<details>`; o resto, título + textos migrados. |
| `faststore/src/pages/HomePage.tsx`, `ProductListingPage.tsx`, `ProductDetailPage.tsx`, `InstitutionalPage.tsx`, `<View>Page.tsx` | Uma página por página da IR que não é `discard`, compondo as seções geradas dela. Seções nativas/customizadas/conteúdo/descartadas entram como comentário com o motivo, não como código fingido. |
| `faststore/src/preview.tsx` | Preview mínimo verificável: importa as páginas geradas e renderiza HTML no servidor (`renderToStaticMarkup`), incluindo até 8 produtos reais do dump na seção de vitrine, quando há dados. |
| `faststore/tsconfig.json` | tsconfig do preview (strict, `jsx: react-jsx`, `noEmit`), para provar com `tsc --noEmit` que o TSX gerado compila. |
| `faststore/src/theme/tokens.ts` e `tokens.css` | Tokens extraídos da origem (cores, fonte, raio, espaçamento, breakpoints) já resolvidos para os papéis que as seções usam, com os valores de origem preservados em `source`. Sem token detectado, entram valores padrão declarados no código — conferir com a identidade visual. |
| `faststore/cms/content.json` | Conteúdo das páginas não descartadas (título, meta, seções com headings/textos) para o Headless CMS, em modo dry-run: nada foi publicado. |
| `faststore/redirects.json` e `faststore/redirects.csv` | Redirects 301 da URL antiga para o padrão VTEX/FastStore, com nota por redirect. Ver abaixo. |
| `vtex/import-plan.json` | Plano de importação em dry-run: ordem de chamadas, payloads-modelo derivados dos campos reais detectados, estratégia de idempotência, contagens de dados, mapa de IDs e lista de reconciliação. Nenhuma chamada foi feita. |
| `vtex/id-map.json` | Mapa de IDs origem→destino da IR (`targetId` nasce `null` e é preenchido pela importação real). |
| `relatorio-paridade.md` | Relatório de paridade inicial: o que foi lido, o que conferir antes da virada, divergências conhecidas, perguntas pendentes, componentes customizados a construir e limites honestos da fatia. Clientes listados com e-mail mascarado. |
| `loja.rhe` | A loja na linguagem `.rhe`: especificação legível e editável da IR, **sem dados de clientes/pedidos**. Editar e recompilar com `compile`. Ver [linguagem-rhe.md](linguagem-rhe.md). |
| `store-ir-v1.json` | A Store IR v1 completa. Com `--dump`, contém e-mail/documento de clientes: arquivo sensível. |

Na loja Laravel de exemplo do repositório, com o dump de exemplo, a análise
gera 25 artefatos no total. Comando real:

```bash
npm run cli -- analyze fixtures/mini-loja-laravel --target faststore \
  --dump fixtures/mini-loja-laravel/dump.sql --out demo-output-faststore
```

### Redirects: declarado vence heurística

Os redirects são montados em duas camadas:

1. **Redirect declarado por humano** na linguagem `.rhe`
   (`redirect "/a" -> "/b" 301`) entra primeiro e **vence a heurística** para
   a mesma URL de origem.
2. **Heurística de padrão VTEX** para as rotas GET da vitrine restantes
   (ex.: `/produtos/<slug>` → `/<slug>/p`, `/categorias/<slug>` → `/<slug>`),
   com a nota "revisar slug a slug com dados reais" em cada um.

Página institucional mantém a URL e não gera redirect. Redirect de produto/
categoria cuja URL de origem só existe por slug do banco (rota `fallback`)
precisa da lista de slugs na migração real — o gerador não inventa padrão.
SEO não perdoa chute: todo redirect gerado precisa de revisão humana antes de
ir ao ar.

### O preview compila e renderiza — e o limite disso

O TSX gerado compila com `tsc --noEmit` e o preview renderiza HTML no
servidor com os produtos reais do dump. A prova é reproduzível:

```bash
npm run verify:faststore
```

Isso prova que o código gerado é TypeScript/React válido e renderizável
isolado. **Não** prova integração com o starter FastStore oficial, nem compra
em conta VTEX, nem que a vitrine está aprovada: os componentes gerados são
ponto de partida revisável (layout, acessibilidade e dados reais precisam de
revisão), e a prova dentro do starter com conta é a homologação. O próprio
relatório de paridade gerado registra esse limite.

## Gerador Shopify

Acionado por `analyze --target shopify`, no pipeline v0. Gera artefatos de
partida a partir do inventário; **não chama a API da Shopify**.

| Artefato | O que é |
| --- | --- |
| `shopify-products-template.csv` | Template CSV de produtos no formato Shopify, com **uma linha de exemplo** ("Produto de exemplo — apagar", `Published=FALSE`, `Status=draft`) para apagar antes de importar. A descrição do artefato lista os campos detectados na entidade de produto da origem para mapear para coluna/metafield. Não é o catálogo migrado: é o molde. |
| `shopify-redirects.csv` | Redirects 301 (`Redirect from`/`Redirect to`) das rotas GET da vitrine para o padrão Shopify (`/produtos/<slug>` → `/products/<slug>`, `/categorias/...` → `/collections/...`, `/paginas/...` → `/pages/...`, `/blog/...` → `/blogs/news/...`). Heurística de partida: revisar um a um. |
| `sections/featured-collection-migracao.liquid` | Esqueleto de seção Liquid de coleção em destaque, com schema de settings (título, coleção, limite) e preset. Primeira versão para um dev revisar e estilizar; cita a view de origem quando detectada. |
| `shopify-migration-map.json` | Mapa entidade de origem → recurso Shopify (Product/Collection/Customer/Order/Discount/Page, nativo ou decisão manual) e regra → destino (nativo, revisão fiscal, desconto/Function/app). |

Junto vão `plano-migracao.json` (plano completo com classificações) e
`relatorio-migracao.md`. Como é pipeline v0, não há leitura de dump nem dados
reais aqui: valores de catálogo entram por importação assistida a partir do
template e do mapa.

## Gerador VTEX IO

Acionado por `analyze --target vtex`, também no pipeline v0. Gera o
mapeamento e o esqueleto de app; **não chama a API da VTEX**. (A escrita real
na VTEX é do importador, abaixo, a partir da IR v1 com dados.)

| Artefato | O que é |
| --- | --- |
| `vtex-catalog-mapping.json` | Mapeamento entidade de origem → recurso VTEX (Catalog Product+SKU, Department/Category, Master Data CL, OMS, Promotions, CMS/FastStore, nativo ou decisão manual) e regra → destino, com o aviso de validar especificações, políticas comerciais e tabelas de preço na conta antes de importar. |
| `vtex-redirects.json` | Redirects 301 das rotas GET da vitrine para o padrão VTEX, heurísticos, para revisar um a um. |
| `vtex-io-app/manifest.json` | Esqueleto de manifest de app VTEX IO (`vendor: "suaempresa"`, `name: "migracao-custom"`, builders `node`/`store`) para abrigar regras e integrações customizadas. Trocar vendor/name pelos da conta real antes de publicar. |
| `vtex-io-app/store/interfaces.json` | Esqueleto de interfaces de storefront (`store.home` com rich-text e shelf de destaques) derivado da vitrine de origem. |

## O classificador v0 e o esforço heurístico

No pipeline v0, o classificador (`src/classifier.ts`) decide o destino de
cada item do inventário — entidade, rota, view, regra, integração e service
não explicado — entre `native`, `migrate-data`, `generate-theme`,
`generate-app`, `manual-rewrite` e `discard`, com confiança, motivo em
português e evidência. O princípio central: carrinho, checkout, admin e
pedidos próprios morrem na migração (o destino já tem os seus); o que tem
valor é o dado, a vitrine e a regra que diferencia a loja. Regra fiscal vai
para revisão humana; entidade ou service sem correspondência óbvia vai para
`manual-rewrite` com confiança baixa, não para um destino chutado.

Cada classificação carrega uma **estimativa de esforço em horas (mín–máx)**.
Ela é heurística determinística por tipo de item, para triagem — o próprio
plano gerado rotula: *"Estimativa heurística determinística para triagem; não
é orçamento. Revisão humana obrigatória."* Não use o número como orçamento de
migração.

## Importador VTEX executável

O importador (`src/importers/vtex.ts`) escreve na VTEX a partir da Store IR v1
**com dados** — ou seja, gerada com `--dump`. IR sem dados é recusada com a
explicação de rodar a análise com dump antes. É o único importador executável
hoje: `--target` diferente de `vtex` é recusado pela CLI.

### Ordem de recursos

A escrita segue ordem de dependência (`VTEX_RESOURCE_ORDER`), para cada
payload já encontrar o ID de destino do que ele referencia:

```text
categories → brands → products → skus → prices → stock
           → customers → coupons → orders (por último)
```

Pedidos vão por último de propósito: como pedido histórico não tem importação
documentada no OMS (ver abaixo), a recusa honesta do transporte HTTP não pode
bloquear o restante da migração. A marca (`brands`) entra antes dos produtos
porque produto VTEX exige marca associada: a origem nem sempre traz marca por
produto, então o importador cria uma marca com o nome da loja para revisar
depois, com aviso no relatório, em vez de criar produto sem marca.

### Modos de execução

```bash
# Dry-run por padrão: monta os payloads, não chama transporte nenhum
npm run cli -- import --target vtex --ir demo-output-faststore/store-ir-v1.json

# Execução contra o transporte mock (memória, sem rede): teste e demo
npm run cli -- import --target vtex --ir demo-output-faststore/store-ir-v1.json \
  --state demo-output-faststore/vtex/import-state.json \
  --report demo-output-faststore/vtex/relatorio-importacao.md \
  --execute --mock

# Execução real: credenciais só de variáveis de ambiente, nunca de arquivo
VTEX_ACCOUNT=minha-loja VTEX_APP_KEY=... VTEX_APP_TOKEN=... \
  npm run cli -- import --target vtex --ir demo-output-faststore/store-ir-v1.json \
  --state estado-vtex.json --execute
```

- **Dry-run é o padrão** (sem `--execute`, ou com `--dry-run` explícito; os
  dois juntos são recusados). Ele monta cada payload validando as referências
  e reporta tudo como `planned`, sem chamar transporte.
- **`--execute --mock`** executa contra o transporte em memória: prova
  idempotência e retomada sem rede. Na loja de exemplo com dump, são 43
  registros criados na primeira rodada e os mesmos 43 atualizados na segunda,
  sem duplicar nenhum.
- **`--execute` real** exige `VTEX_ACCOUNT`, `VTEX_APP_KEY` e
  `VTEX_APP_TOKEN` no ambiente; sem elas, a execução é recusada nomeando as
  variáveis que faltam. `VTEX_WAREHOUSE_ID` é opcional, com padrão `1_1` — o
  warehouse precisa existir na conta e o ID real deve ser confirmado nela.
  Credencial nunca vai para arquivo, estado, relatório ou log; erro HTTP
  traz método, URL, status e corpo truncado, sem headers.

### Estado, idempotência e retomada

- O **estado** (`--state estado.json`) é o mapa origem→destino da importação:
  por item, recurso, ID de origem, `targetId`, ação (`created`/`updated`) e
  data. **Só IDs — sem PII, sem credencial.**
- O estado é **persistido após cada item** concluído (escrita atômica via
  arquivo temporário + rename, feita pela CLI). Falha no meio interrompe a
  execução, marca o relatório como `interrompido` e avisa onde parou; rodar
  de novo **retoma** do item que faltou.
- **Idempotência**: item com `targetId` no estado é atualizado (PUT/PATCH)
  em vez de criado de novo. Rodar a importação duas vezes atualiza, não
  duplica.
- Estado de um transporte não mistura com outro: executar com transporte
  diferente do gravado no estado (ex.: estado do mock com execução real) é
  recusado, com a orientação de usar outro arquivo de estado.

### Relatório com máscaras

O relatório (`--report relatorio.md`, ou stdout sem a flag) traz o modo
(dry-run/execução), o transporte, o status
(`planejado`/`concluido`/`interrompido`), a tabela de totais por recurso
(criados/atualizados/planejados/erros), os erros item a item, os clientes com
**e-mail e documento mascarados** e os avisos honestos da execução (marca com
nome da loja, cupom sem promoção, SKU inativo, pedido histórico, payload não
validado contra conta real). Senha não migra: o relatório registra que cada
cliente redefine no primeiro acesso.

### Payloads conferidos na documentação, não contra conta real

Endpoints e payloads foram **conferidos contra a documentação oficial da
VTEX em 2026-12-23** (fontes e divergências corrigidas em
[prova-real.md](prova-real.md)), mas **não foram validados contra uma conta
VTEX real**. A primeira execução real é validação assistida em homologação,
conferindo recurso a recurso. O que a conferência mudou e o código faz hoje:

- **Marca obrigatória**: produto exige `BrandId`; o importador cria a marca
  (nome da loja) antes dos produtos. Categoria sai sem campo `Slug`
  inventado, com `Title`, `Keywords`, `ShowInStoreFront` e
  `FatherCategoryId: null` na raiz; produto com `DepartmentId` (categoria
  raiz), `CategoryId`, `IsVisible`, `Title`, `DescriptionShort`, e update
  reenviando todos os campos com `Id` (senão o que falta é apagado).
- **SKU nasce inativo**: criar SKU ativo retorna 400 na VTEX. A criação sai
  com `IsActive: false` e `ActivateIfPossible: true`; o update pede
  `IsActive: true`. Ativação real exige imagem, especificações e dimensões,
  que o importador ainda não sobe.
- **Preço em `api.vtex.com/pricing`**: `PUT
  https://api.vtex.com/{account}/pricing/prices/{itemId}` com
  `Accept: application/vnd.vtex.pricing.v3+json`, só `basePrice` +
  `listPrice` — sem custo inventado. Preço base é o do SKU, ou o promocional
  do produto, ou o preço do produto.
- **Estoque** por `PATCH .../warehouses/{warehouseId}/quantity`, só com
  quantidade e `unlimitedQuantity: false`, sem zerar lead time.
- **Cliente no Master Data** (entidade CL): nome separado em
  `firstName`/`lastName`, `documentType` CPF/CNPJ e `isCorporate` pelo
  tamanho do documento, `localeDefault: "pt-BR"`, `isNewsletterOptIn: false`.
  O estado guarda o `DocumentId` sem prefixo — o `Id` vem com prefixo `CL-` e
  quebraria o PATCH seguinte.
- **Cupom sem desconto próprio**: cupom VTEX não carrega desconto; ele só
  funciona associado a uma promoção. O importador cria o cupom com
  `utmSource` determinístico `storhe-<codigo>` para associar à promoção
  correspondente, que ainda precisa ser criada com o desconto da origem —
  cupom sem promoção não concede desconto, e o relatório avisa.

### Pedido histórico: recusado no HTTP, mantido para replay

Não há endpoint documentado de importação de pedido histórico para dentro do
OMS VTEX — a integração de pedidos é VTEX → ERP, via Feed/Hook. Em vez de
chamar endpoint inventado e fingir migração, o **transporte HTTP recusa o
recurso `orders`** com erro explícito, depois de todo o resto já ter entrado.
O payload do pedido (valores em centavos, itens com quantidade e preço)
continua existindo no **mock e no dry-run**, para replay e reconciliação
origem × destino. O destino do histórico — replay, app próprio na conta ou
consulta fora da VTEX — é decisão com o cliente, registrada no relatório.

### O que ainda não migra pelo importador

- **Imagem, especificações e dimensões de SKU** — por isso o SKU nasce
  inativo e a ativação é passo de homologação.
- **Endereço de cliente** (entidade AD do Master Data).
- **Promoção associada ao cupom** — o cupom entra com `utmSource`
  determinístico; a promoção com o desconto precisa ser criada.
- **Pedido histórico para dentro do OMS** — recusado por desenho, acima.
- **Senha de cliente** — não migra nunca; redefinição no primeiro acesso.
- **Marca real por produto** — entra a marca com nome da loja, para revisar.

## Como escrever um gerador novo

Gerador novo consome **só a IR** (v1 para destino novo; o inventário v0 é o
formato legado dos geradores Shopify/VTEX IO) e devolve artefatos:

```ts
export interface Artifact {
  filename: string; // caminho relativo na pasta de saída
  contentType: string;
  description: string; // em pt-BR, dizendo o que é e o que revisar
  content: string;
}
```

Regras, as mesmas dos geradores existentes:

1. **Só a IR**: nada de reler o projeto de origem nem de depender de leitor
   específico. Se falta informação, ela falta na IR — o conserto é no leitor
   ou no modelo, não um atalho no gerador.
2. **Artefato é `filename`/`content`**: a CLI escreve na pasta de saída
   criando subpastas. Nome de arquivo estável e determinístico; mesma IR,
   mesmos artefatos.
3. **Dry-run rotulado**: plano, template e conteúdo para importar dizem no
   próprio artefato que nada foi chamado/publicado/importado. Linha de
   exemplo se declara exemplo para apagar.
4. **Nunca fingir importado**: sem chamada real ao destino, não escreva
   "importado", "publicado" nem "sincronizado" em artefato, descrição ou
   relatório. Escrita real é trabalho de importador, com estado, idempotência
   e credencial só de ambiente.
5. **Heurística com nota de revisão**: redirect, mapeamento e payload-modelo
   carregam a nota de que precisam de revisão humana. Decisão declarada pelo
   humano (ex.: redirect em `.rhe`) vence a heurística.
6. **PII mascarada em relatório** e fora de artefato que não precisa dela;
   segredo nunca entra.
7. **Teste esperado**: gerar a partir da fixture, conferir os artefatos
   nomeados e o conteúdo essencial, e — quando o artefato é código —
   provar que compila/renderiza isolado, declarando o limite dessa prova.

## Para onde ir daqui

- [arquitetura.md](arquitetura.md) — pipelines, decisões e estado por peça
- [leitores.md](leitores.md) — de onde a IR vem
- [guia-de-migracao.md](guia-de-migracao.md) — análise, revisão, dry-run, homologação e virada
- [prova-real.md](prova-real.md) — payloads VTEX contra a documentação e checklist de homologação
- [seguranca-e-privacidade.md](seguranca-e-privacidade.md) — credenciais, PII e arquivos sensíveis
- [cli-e-api.md](cli-e-api.md) — comandos e flags em detalhe
- [perguntas-frequentes.md](perguntas-frequentes.md) — dúvidas comuns
- [README.md](README.md) — índice da documentação
