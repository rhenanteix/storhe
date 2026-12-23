# Store IR — o modelo único no meio da Sto**rhe**

A Store IR (Intermediate Representation) é a especificação versionada da
loja, independente de plataforma: produtos, páginas, regras, integrações,
URLs, dados e perguntas pendentes, tudo em um modelo só. Ela é o meio único
da Sto**rhe**:

```text
leitores de origem ──▶ Store IR versionada ──▶ geradores de destino
Laravel, React,        (JSON; forma legível     FastStore, Shopify,
Vue, Angular, dump      na linguagem .rhe)       VTEX, importador
```

Este documento descreve as duas versões que existem no código — a v0
(`src/types.ts`) e a v1 (`src/store-ir-v1.ts`) —, a estrutura campo a campo
da v1, a semântica de evidência/confiança, o mapa de IDs, a validação
automática e a relação com a linguagem [`.rhe`](linguagem-rhe.md). Para o
desenho geral do motor, veja [Arquitetura](arquitetura.md) e o
[índice da documentação](../README.md).

## 1. Por que a IR existe

Sem um modelo intermediário, migrar de N origens para M destinos pede um
conversor para cada par origem→destino, e cada plataforma nova obriga a
revisitar todas as outras. Com a Store IR no meio, cada plataforma nova
precisa de **um** lado só: um leitor que produz a IR, ou um gerador que a
consome. É o mesmo desenho de um compilador: front-ends leem, back-ends
geram, a representação intermediária é o contrato entre eles.

Três consequências práticas desse desenho:

- **O diagnóstico é o produto intermediário.** A IR carrega, item a item, o
  que foi encontrado, com evidência arquivo:linha e confiança de 0 a 1. Antes
  de gerar qualquer coisa no destino, dá para revisar o que o motor entendeu
  da loja — e o que ele não entendeu vira pergunta para humano, não chute
  silencioso.
- **A paridade é conferível.** Como origem e destino falam com o mesmo
  modelo, dá para comparar inventário, regras e URLs antes da virada e
  apontar o que falta, item a item. A prova em loja real está em
  [Prova real](prova-real.md).
- **A IR é editável por humano na forma `.rhe`.** O JSON é o formato de
  máquina; a [linguagem `.rhe`](linguagem-rhe.md) é a mesma IR em sintaxe
  declarativa, com ida e volta idêntica provada por teste. Corrigiu uma
  regra no `.rhe`? Recompila e gera de novo.

A Store IR **não é um CMS** e não opera a loja: quem opera é a plataforma de
destino. O motor lê, traduz, gera e valida a mudança.

## 2. v0 × v1: duas versões, dois trabalhos

| | v0 — `store-ir/v0` | v1 — `store-ir/v1` |
|---|---|---|
| Código | `src/types.ts` | `src/store-ir-v1.ts` |
| Papel | diagnóstico e plano de migração para Shopify/VTEX | fatia vertical Laravel+Blade → VTEX/FastStore, dados do banco e linguagem `.rhe` |
| Forma | `MigrationPlan`: inventário + classificações + resumo + artefatos | `StoreIrV1`: backend, regras, apresentação, mapa de IDs, dados, perguntas |
| Evidência | `Evidence { file, detail }` (sem linha) | `EvidenceRef { file, line, detail }` (com linha) |
| Confiança | na classificação de cada item | em cada item da IR |
| Linguagem `.rhe` | não | compila para/de a v1 |

A v0 continua valendo para o diagnóstico Shopify/VTEX; a v1 é uma extensão
versionada para o que a fatia vertical precisa: backend detalhado (rotas com
nome/controller, models com relacionamentos, tabelas/colunas), regras como
intenção (condição → efeito), apresentação (páginas, seções classificadas,
tokens, interações, SEO), dados reais do dump, mapa de IDs origem→destino e
perguntas pendentes. As duas coexistem no código; não há conversão automática
v0→v1 — cada fluxo produz a sua.

### 2.1 A v0 em resumo

O plano v0 (`MigrationPlan`) tem: `storeIrVersion` (`store-ir/v0`),
`schemaVersion` (`0.1`), `generatedAt`, `target` (`shopify` ou `vtex`),
`source` (nome do projeto, stack com linguagens/frameworks/dependências —
só nomes, nunca valores de config —, arquivos varridos/ignorados, avisos),
`inventory`, `classifications`, `summary` e `artifacts`.

O inventário (`Inventory`) lista o que foi encontrado na origem:

| Lista | Item | Campos principais |
|---|---|---|
| `entities` | `Entity` | `name`, `kind` (`product`, `category`, `customer`, `order`, `coupon`, `cart`, `payment`, `shipment`, `review`, `page`, `unknown`), `table?`, `fields`, `evidence` |
| `routes` | `RouteInfo` | `method`, `path`, `area`, `evidence` |
| `views` | `ViewInfo` | `name`, `technology` (`blade`, `react`, `vue`, `other`), `area`, `evidence` |
| `rules` | `BusinessRule` | `kind` (mesmos kinds de regra da v1), `signals` (termos que sustentam a detecção), `evidence` |
| `integrations` | `Integration` | `name`, `category` (mesmas categorias da v1), `evidence` |
| `codeUnits` | `CodeUnit` | `name`, `kind` (`controller`/`service`), `evidence` |

Cada item do inventário recebe uma `Classification`: `id`, `category`
(`entity`, `route`, `view`, `rule`, `integration`, `code`), `name`,
`classification`, `confidence` (0–1, heurístico e determinístico, sem LLM),
`effortHoursEstimate { min, max }` (estimativa heurística de esforço humano),
`rationale` e `evidence`. O `summary` agrega contagens por classificação e o
esforço total estimado; `artifacts` são os arquivos gerados do plano
(`filename`, `contentType`, `description`, `content`).

As seis classificações da v0 dizem o destino de cada item:

| Classificação | Significado |
|---|---|
| `native` | o destino já tem pronto: só configurar |
| `migrate-data` | dado que precisa ser importado |
| `generate-theme` | vitrine a recriar no tema do destino |
| `generate-app` | regra/integração que vira app ou função no destino |
| `manual-rewrite` | sem caminho automático confiável: um dev reescreve |
| `discard` | código que morre na migração (carrinho/checkout/admin próprios) |

Não confundir com a classificação de página/seção da v1 (`native`,
`generated-section`, `custom-component`, `content`, `discard`, seção 5):
são vocabulários de versões diferentes, com sobreposição parcial de nomes.

## 3. Estrutura de topo da v1

```jsonc
{
  "version": "store-ir/v1",
  "generatedAt": "2026-12-23T00:00:00.000Z",
  "store": { /* opcional: identidade declarada na .rhe */ },
  "redirects": [ /* opcional: redirects declarados */ ],
  "source": { /* metadados da leitura */ },
  "backend": { "routes": [], "models": [], "tables": [], "codeUnits": [], "integrations": [] },
  "rules": [],
  "presentation": { "pages": [], "sections": [], "tokens": {}, "interactions": [], "seo": [] },
  "idMap": { "entries": [], "note": "..." },
  "data": { /* opcional: dados reais do dump */ },
  "questions": []
}
```

| Campo | Tipo | Obrigatório | Significado |
|---|---|---|---|
| `version` | `"store-ir/v1"` (literal) | sim | versão do contrato; validação recusa outra |
| `generatedAt` | texto (ISO) | sim | quando a IR foi gerada |
| `store` | `IrStore` | não | identidade declarada na linguagem `.rhe`; leitores não preenchem |
| `redirects` | `IrRedirect[]` | não | redirects declarados por humano; geradores mesclam com os heurísticos, com o declarado vencendo |
| `source` | objeto (abaixo) | sim | metadados da leitura que produziu a IR |
| `backend` | objeto (abaixo) | sim | inventário do backend de origem |
| `rules` | `RuleIntent[]` | sim | regras de negócio como intenção |
| `presentation` | objeto (abaixo) | sim | páginas, seções, tokens, interações, SEO |
| `idMap` | `{ entries, note }` | sim | mapa de IDs origem→destino |
| `data` | `IrData` | não | dados reais lidos do dump; ausente em diagnóstico só de código |
| `questions` | `HumanQuestion[]` | sim | perguntas pendentes para humano |

`source`:

| Campo | Tipo | Significado |
|---|---|---|
| `projectName` | texto | nome do projeto de origem (sem caminho absoluto) |
| `languages` | texto[] | linguagens detectadas/declaradas |
| `frameworks` | texto[] | frameworks detectados/declarados |
| `filesScanned` | número | arquivos varridos na leitura |
| `filesSkipped` | número | arquivos ignorados na leitura |
| `warnings` | texto[] | avisos da leitura |
| `readersUsed` | texto[] | leitores que produziram esta IR |

`backend` agrupa `routes` (`IrRoute[]`), `models` (`IrModel[]`), `tables`
(`IrTable[]`), `codeUnits` (`IrCodeUnit[]`) e `integrations`
(`IrIntegration[]`). `presentation` agrupa `pages` (`IrPage[]`), `sections`
(`IrSection[]`, lista plana ligada às páginas por `pageId`), `tokens`
(`DesignTokens`), `interactions` (`IrInteraction[]`, globais) e `seo`
(lista de `{ url, title?, metaDescription?, pageId }`).

Nas tabelas das próximas seções, **Opcional** marca os campos que podem
estar ausentes no JSON. Todo o resto está sempre presente (listas e objetos
vazios inclusive).

## 4. Interfaces da v1, campo a campo

### 4.1 `EvidenceRef` e `HumanQuestion`

`EvidenceRef` — de onde uma conclusão veio. Todo item da IR carrega uma lista
delas (seção 6).

| Campo | Tipo | Opcional | Significado |
|---|---|---|---|
| `file` | texto | não | caminho relativo ao projeto analisado; nunca conteúdo de `.env` |
| `line` | número | não | linha 1-based onde a evidência foi encontrada |
| `detail` | texto | não | o que foi encontrado ali, em pt-BR |

`HumanQuestion` — o que o motor não decidiu sozinho.

| Campo | Tipo | Opcional | Significado |
|---|---|---|---|
| `id` | texto | não | identificador da pergunta (ex.: `q:relatorio-custom`) |
| `topic` | texto | não | item que motivou a pergunta; para regra de baixa confiança, é o id da regra |
| `question` | texto | não | a pergunta para o humano; vazia é erro de validação |
| `reason` | texto | não | por que o motor não decidiu sozinho |
| `confidence` | número 0–1 | não | confiança na detecção que gerou a pergunta |
| `evidence` | `EvidenceRef[]` | não | evidências da detecção |

### 4.2 Backend: `IrRoute`, `IrModel`, `IrTable`, `IrCodeUnit`, `IrIntegration`

`IrRoute`:

| Campo | Tipo | Opcional | Significado |
|---|---|---|---|
| `id` | texto | não | identificador da rota |
| `method` | texto | não | método HTTP como detectado/declarado (`GET`, `POST`, …) |
| `uri` | texto | não | caminho da rota |
| `name` | texto | sim | nome da rota na origem |
| `controller` | texto | sim | controller que atende a rota |
| `action` | texto | sim | método/ação do controller |
| `area` | enum | não | `storefront`, `admin`, `api`, `checkout`, `account` ou `unknown` |
| `confidence` | número 0–1 | não | |
| `evidence` | `EvidenceRef[]` | não | |

`IrModel` e seu `IrRelationship`:

| Campo | Tipo | Opcional | Significado |
|---|---|---|---|
| `id` | texto | não | identificador do model |
| `name` | texto | não | nome do model (`Produto`) |
| `table` | texto | não | tabela associada |
| `tableInferred` | booleano | não | `true` quando a tabela foi inferida por convenção, não declarada |
| `fillable` | texto[] | não | campos de atribuição em massa |
| `casts` | mapa texto→texto | não | campo → tipo de cast |
| `relationships` | `IrRelationship[]` | não | relacionamentos detectados |
| `confidence` / `evidence` | | não | |

| Campo de `IrRelationship` | Tipo | Opcional | Significado |
|---|---|---|---|
| `method` | texto | não | método do relacionamento (`categoria`) |
| `type` | texto | não | tipo (`belongsTo`, `hasMany`, …), texto livre |
| `target` | texto | não | model alvo (`Categoria`) |
| `evidence` | `EvidenceRef[]` | não | |

`IrTable` e sua `IrColumn`:

| Campo | Tipo | Opcional | Significado |
|---|---|---|---|
| `id` | texto | não | identificador da tabela |
| `name` | texto | não | nome da tabela |
| `columns` | `IrColumn[]` | não | colunas detectadas |
| `confidence` / `evidence` | | não | |

| Campo de `IrColumn` | Tipo | Opcional | Significado |
|---|---|---|---|
| `name` | texto | não | nome da coluna |
| `type` | texto | não | tipo como detectado (`bigint`, `string`, …), texto livre |
| `nullable` | booleano | não | aceita nulo |
| `unique` | booleano | não | índice único |
| `default` | texto | sim | valor padrão, como texto |
| `evidence` | `EvidenceRef[]` | não | |

`IrCodeUnit` e seu `IrCodeMethod`:

| Campo | Tipo | Opcional | Significado |
|---|---|---|---|
| `id` | texto | não | identificador da unidade |
| `name` | texto | não | nome da classe/unidade |
| `kind` | `controller` ou `service` | não | |
| `methods` | `IrCodeMethod[]` | não | métodos detectados |
| `confidence` / `evidence` | | não | |

| Campo de `IrCodeMethod` | Tipo | Opcional | Significado |
|---|---|---|---|
| `name` | texto | não | nome do método |
| `visibility` | texto | não | `public`, `private`, … |
| `params` | texto | não | parâmetros como texto (`cep, peso`) |
| `returnType` | texto | sim | tipo de retorno declarado |
| `returnsView` | texto | sim | view retornada, quando detectável |
| `signals` | texto[] | não | sinais que sustentam a leitura do método |
| `evidence` | `EvidenceRef[]` | não | |

`IrIntegration`:

| Campo | Tipo | Opcional | Significado |
|---|---|---|---|
| `id` | texto | não | identificador da integração |
| `name` | texto | não | nome legível (`Mercado Pago`) |
| `category` | enum | não | `payment`, `shipping`, `erp`, `email`, `analytics`, `search`, `storage`, `messaging` ou `other` |
| `configKeys` | texto[] | não | só nomes de chave de config/dependência — nunca valores |
| `confidence` / `evidence` | | não | |

### 4.3 `RuleIntent` — regra como intenção

| Campo | Tipo | Opcional | Significado |
|---|---|---|---|
| `id` | texto | não | identificador da regra |
| `kind` | enum | não | `discount`, `coupon`, `shipping`, `pricing`, `payment`, `tax`, `stock`, `loyalty`, `subscription`, `b2b` ou `other` |
| `title` | texto | não | título legível da regra |
| `condition` | `{ type, value?, description }` | sim | condição detectada/declarada |
| `effect` | `{ type, value?, description }` | sim | efeito detectado/declarado |
| `vtexHome` | texto | não | casa sugerida no destino VTEX/FastStore |
| `confidence` / `evidence` | | não | |

Em `condition`/`effect`, `type` é texto livre (os tipos conhecidos gerados
pela linguagem `.rhe` estão em
[linguagem-rhe.md](linguagem-rhe.md#83-como-a-condição-compila-para-a-ir)),
`value` é número ou texto quando existe, e `description` é a leitura humana
da condição/efeito. A IR guarda a intenção; quem executa é a plataforma de
destino.

### 4.4 Apresentação: `IrPage`, `IrSection`, `IrInteraction`, `DesignTokens`

`IrPage`:

| Campo | Tipo | Opcional | Significado |
|---|---|---|---|
| `id` | texto | não | identificador da página |
| `type` | enum | não | `home`, `plp`, `pdp`, `content`, `search`, `checkout`, `admin`, `account` ou `other` |
| `view` | texto | não | identificador na origem: view Blade (`produtos.index`), rota Next/Nuxt (`produtos/[slug]`) ou componente Angular |
| `url` | texto | sim | URL pública da página |
| `routeName` | texto | sim | nome da rota |
| `layout` | texto | sim | layout/template pai |
| `title` | texto | sim | título da página |
| `metaDescription` | texto | sim | meta description |
| `h1` | texto | sim | heading principal |
| `sectionIds` | texto[] | não | ids das seções da página, na ordem |
| `analyticsEvents` | texto[] | sim | eventos de analytics detectados (gtag/fbq/dataLayer/track) |
| `classification` | enum | não | destino da página (seção 5) |
| `rationale` | texto | não | porquê da classificação, em pt-BR |
| `confidence` / `evidence` | | não | |

`IrSection` — as seções vivem em lista plana em `presentation.sections` e
apontam para a página dona:

| Campo | Tipo | Opcional | Significado |
|---|---|---|---|
| `id` | texto | não | identificador da seção |
| `pageId` | texto | não | id da página dona; precisa existir |
| `name` | texto | não | nome detectado (`hero`, `destaques`, `faq`, …) |
| `kind` | texto | não | tipo semântico da seção, texto livre |
| `classification` | enum | não | destino da seção (seção 5) |
| `rationale` | texto | não | porquê da classificação |
| `headings` | texto[] | não | headings encontrados |
| `texts` | texto[] | não | textos encontrados |
| `includes` | texto[] | não | includes/partials referenciados |
| `interactions` | `IrInteraction[]` | não | interações dentro da seção |
| `candidateReuse` | booleano | sim | `true` quando o componente de origem já é React e pode ser reaproveitado/adaptado no destino em vez de recriado da especificação; ausente = sem reaproveitamento direto |
| `reuseNote` | texto | sim | por que é (ou não) candidato a reaproveitamento |
| `confidence` / `evidence` | | não | |

`IrInteraction` — aparece dentro de seção e na lista global
`presentation.interactions`. Não tem `id` nem `confidence`:

| Campo | Tipo | Opcional | Significado |
|---|---|---|---|
| `kind` | enum | não | `form`, `filter`, `search`, `add-to-cart`, `variation`, `shipping-calculator`, `newsletter`, `navigation` ou `other` |
| `description` | texto | não | descrição legível |
| `action` | texto | sim | destino da ação (`/newsletter`) |
| `method` | texto | sim | método (`GET`, `POST`, …) |
| `fields` | texto[] | não | campos do formulário/interação |
| `evidence` | `EvidenceRef[]` | não | |

`DesignTokens` — mapas nome→valor em texto, mais breakpoints e evidência:

| Campo | Tipo | Opcional | Significado |
|---|---|---|---|
| `colors` | mapa texto→texto | não | cores nomeadas |
| `fonts` | mapa texto→texto | não | fontes nomeadas |
| `radii` | mapa texto→texto | não | raios de borda nomeados |
| `spacing` | mapa texto→texto | não | espaçamentos nomeados |
| `breakpoints` | número[] | não | breakpoints em pixels |
| `cssVariables` | mapa texto→texto | não | variáveis CSS brutas de `:root`, nome → valor |
| `evidence` | `EvidenceRef[]` | não | de onde os tokens vieram |

### 4.5 `IrStore` e `IrRedirect`

`IrStore` — identidade declarada na linguagem `.rhe` (leitores não
preenchem):

| Campo | Tipo | Opcional | Significado |
|---|---|---|---|
| `name` | texto | não | nome da loja; vazio é erro de validação |
| `currency` | texto | não | código ISO de 3 letras maiúsculas (`BRL`) |
| `locale` | texto | não | formato `pt-BR` |

`IrRedirect` — redirect declarado por humano:

| Campo | Tipo | Opcional | Significado |
|---|---|---|---|
| `from` | texto | não | caminho de origem, absoluto (`/loja`) |
| `to` | texto | não | caminho de destino, absoluto (`/`) |
| `status` | número | não | 301, 302, 307 ou 308 |
| `note` | texto | sim | nota da decisão |

### 4.6 `IdMapEntry`

| Campo | Tipo | Opcional | Significado |
|---|---|---|---|
| `sourceKind` | texto | não | tipo do registro na origem |
| `sourceId` | texto | não | id do registro na origem |
| `targetKind` | texto | não | tipo do registro no destino |
| `targetId` | texto ou `null` | não | id no destino; `null` até a importação real preencher |
| `strategy` | texto | não | estratégia de idempotência do item; vazia é erro de validação |

A seção 7 detalha a semântica do mapa.

### 4.7 `IrData` e suas entidades

`data` só existe quando um dump do banco foi lido. Estrutura:

| Campo | Tipo | Significado |
|---|---|---|
| `source.file` | texto | só o nome do arquivo do dump, nunca caminho absoluto |
| `source.tablesFound` | número | tabelas encontradas no dump |
| `source.rowsRead` | número | linhas lidas |
| `source.droppedSensitiveColumns` | texto[] | colunas sensíveis descartadas (`tabela.coluna`, sem valores) |
| `mappings` | `IrDataMapping[]` | como cada entidade foi mapeada da tabela de origem |
| `categories` | `IrCategory[]` | categorias |
| `products` | `IrProduct[]` | produtos |
| `skus` | `IrSku[]` | variações/SKUs |
| `customers` | `IrCustomer[]` | clientes (sensível — seção 10) |
| `coupons` | `IrCoupon[]` | cupons |
| `orders` | `IrOrder[]` | pedidos, com itens |
| `counts` | mapa texto→número | contagens por entidade |
| `warnings` | texto[] | avisos da leitura dos dados |

`IrDataMapping`: `entity` (texto), `table` (texto), `columns` (mapa campo da
IR → coluna de origem), `confidence`, `evidence`.

Entidades — todas com `id` (texto, id de origem), `confidence` e `evidence`,
além dos campos abaixo:

| Entidade | Campos |
|---|---|
| `IrCategory` | `name`; `slug?`; `parentId?` |
| `IrProduct` | `name`; `slug?`; `description?`; `categoryId?`; `price` (número); `pricePromo?` (número); `stock` (número); `image?` |
| `IrSku` | `productId`; `name`; `refId?`; `price?`; `stock?`; `synthesized` (booleano: `true` quando sintetizado para produto sem tabela de variações) |
| `IrCustomer` | `name`; `email`; `document?`; `phone?` |
| `IrCoupon` | `code`; `percent?` (número); `amount?` (número); `expiresAt?` |
| `IrOrder` | `customerId?`; `status`; `total`, `discount`, `shipping` (números); `createdAt?`; `items` (`IrOrderItem[]`) |
| `IrOrderItem` | `id`; `orderId`; `productId?`; `skuId?`; `name?`; `quantity` (número); `unitPrice` (número). Item não tem `confidence`/`evidence` próprios |

## 5. Classificações e tipos da apresentação

Página e seção compartilham o mesmo vocabulário de destino
(`ComponentClass`):

| Classificação | Significado |
|---|---|
| `native` | a plataforma de destino já tem: configurar |
| `generated-section` | seção/página a gerar no tema do destino |
| `custom-component` | componente customizado a construir |
| `content` | conteúdo que vai para o CMS |
| `discard` | morre na migração (checkout/admin próprios, por exemplo) |

Tipos de página (`PageType`): `home`, `plp` (listagem), `pdp` (detalhe de
produto), `content`, `search`, `checkout`, `admin`, `account`, `other`.
O `kind` semântico de seção é texto livre (`hero`, `product-shelf`,
`filters`, …) — quem decide o destino é a `classification`, sempre com
`rationale` explicando o porquê.


## 6. Evidência e confiança

Todo item da IR v1 carrega **evidência** (de onde a conclusão veio:
`arquivo:linha` + detalhe) e **confiança** (número de 0 a 1). A semântica é
a mesma venha o item de um leitor automático ou da linguagem `.rhe`:

- Confiança `1` significa conclusão declarada/confirmada por humano — é o
  padrão do que se escreve à mão na `.rhe` sem declarar `confidence`.
  Leitores emitem valores menores quando a detecção é heurística (um sinal
  textual, uma convenção de nome), e o `detail` da evidência diz qual sinal
  sustentou a conclusão.
- Evidência aponta para o projeto de origem com caminho relativo e linha.
  Nunca contém conteúdo de `.env` — evidência apontando para arquivo `.env`
  é erro de validação. Integração guarda só nomes de chave de config, nunca
  valores.
- Item crítico com confiança baixa vira **pergunta**, nunca chute silencioso.
  O limiar usado pela validação é **0,6**:
  - seção com confiança abaixo de 0,6 gera **aviso** de revisar a
    classificação;
  - regra com confiança abaixo de 0,6 sem uma `HumanQuestion` cujo `topic`
    seja o id da regra é **erro** — a IR não é considerada válida até a
    pergunta existir (a resposta é decisão humana, fora da IR).
- Confiança fora de 0–1 e evidência vazia/inválida são erros de validação
  nos itens conferidos (seção 8).

## 7. Mapa de IDs e idempotência

O `idMap` liga cada registro de origem ao seu correspondente no destino:
`{ entries: IdMapEntry[], note }`. Cada entrada declara `sourceKind` +
`sourceId` (quem é na origem), `targetKind` (o que vira no destino),
`targetId` (o id no destino, `null` até a importação real preencher) e
`strategy` (a estratégia de idempotência daquele item, em texto).

A estratégia é o contrato que torna a importação repetível: rodar de novo
**atualiza** o registro já criado em vez de duplicar. A nota padrão do mapa
diz exatamente isso. A validação garante as duas invariantes estruturais:
nenhuma entrada duplicada para o mesmo `sourceKind:sourceId`, e nenhuma
entrada sem `strategy`. Como o importador executa isso está em
[Geradores e importador](geradores-e-importador.md).

## 8. Validação: `validateStoreIrV1`

`validateStoreIrV1(ir)` devolve `{ valid, errors, warnings }`:

- **Erro** = contrato quebrado; gerador não deve rodar sobre IR com erro. A
  compilação da linguagem `.rhe` falha se a IR gerada tiver erro.
- **Aviso** = item que pede revisão humana, mas não bloqueia o plano.
- `valid` é `true` somente sem erros; avisos não invalidam.

### 8.1 Erros (lista completa das regras)

| Regra | Erro quando |
|---|---|
| Versão | `version` diferente de `store-ir/v1` |
| Página duplicada | duas páginas com o mesmo `id` |
| URL reivindicada | duas páginas com a mesma `url` |
| Confiança | página, seção, rota, model, regra, pergunta ou registro de `data` com confiança fora de 0–1 |
| Evidência | página, seção, rota, model, tabela, regra ou registro de `data` sem evidência, com evidência inválida (arquivo vazio ou linha menor que 1) ou apontando para `.env` |
| Seção órfã | seção cujo `pageId` não existe entre as páginas |
| `sectionIds` quebrado | página listando id de seção inexistente |
| Regra incerta sem pergunta | regra com confiança < 0,6 e nenhuma pergunta com `topic` igual ao id da regra |
| Mapa de IDs duplicado | duas entradas com o mesmo `sourceKind:sourceId` |
| Mapa de IDs sem estratégia | entrada com `strategy` vazia |
| Registro de dados duplicado | categoria/produto/sku/cliente/cupom/pedido com id repetido dentro da sua lista |
| Preço inválido | produto com `price` negativo (ou não numérico) |
| SKU órfão | SKU cujo `productId` não existe entre os produtos |
| Chave sensível em `data` | qualquer chave casando `senha`, `password`, `passwd`, `hash`, `token` ou `secret` (sem diferenciar maiúsculas) dentro de `data`, exceto a própria `droppedSensitiveColumns` |
| Loja sem nome | `store.name` vazio |
| Moeda inválida | `store.currency` fora do padrão de 3 letras maiúsculas |
| Locale inválido | `store.locale` fora do padrão `pt-BR` |
| Redirect relativo | `from` ou `to` sem começar com `/` |
| Redirect para si mesmo | `from` igual a `to` |
| Redirect duplicado | dois redirects com o mesmo `from` |
| Status de redirect inválido | status fora de 301, 302, 307, 308 |
| Pergunta vazia | `question` vazia ou só espaços |

### 8.2 Avisos (lista completa)

| Regra | Aviso quando |
|---|---|
| Home fora de `/` | página `type: "home"` com URL diferente de `/` (ou sem URL) |
| Seção com confiança baixa | seção com confiança < 0,6: revisar classificação |
| Rota repetida na origem | mesmo método + URI aparecendo mais de uma vez |
| Model sem tabela detectada | `model.table` sem tabela correspondente em `backend.tables` |
| Tabela sem colunas | tabela com `columns` vazio |
| Produto com categoria inexistente | `product.categoryId` fora das categorias |
| Pedido com cliente inexistente | `order.customerId` fora dos clientes |

### 8.3 O que a validação não confere

Para não prometer o que o código não faz: a validação atual não confere
evidência/confiança de integrações, unidades de código, tokens, interações,
relacionamentos, colunas, mappings nem perguntas (pergunta só tem confiança
e texto conferidos); não confere se o `pageId` de um item de `seo` existe;
não confere duplicidade de ids fora de páginas/seções/dados/mapa de IDs; e
não avalia se tipos livres (`condition.type`, `effect.type`, tipo de coluna)
fazem sentido no destino. Essas conferências são dos geradores e da revisão
humana sobre a especificação.

## 9. Relação com a linguagem `.rhe`

A `.rhe` é a forma legível e editável **da v1**: compilar um arquivo `.rhe`
produz uma `StoreIrV1` validada, e descompilar uma `StoreIrV1` produz o
`.rhe` canônico, com ida e volta idêntica provada por teste. A v0 não tem
forma `.rhe`. O mapeamento bloco a bloco está na
[referência da linguagem](linguagem-rhe.md#5-visão-geral-dos-blocos-de-topo);
os pontos que importam do lado da IR:

- `store` e `redirects` só nascem de declaração humana na `.rhe` — leitores
  não os preenchem. Redirect declarado vence o heurístico do gerador para a
  mesma origem.
- Sem `confidence`/`evidence` declarados, o item compilado nasce com
  confiança `1` e evidência apontando para a linha da declaração no `.rhe`.
- O artefato `loja.rhe` da análise omite `data` (especificação sem PII); o
  comando `decompile` inclui `data` para a ida e volta ser completa.

## 10. Dados sensíveis na IR

IR com `data` é arquivo sensível: contém nome, e-mail, documento e telefone
de clientes e o histórico de pedidos, porque a importação precisa deles.
Não commitar, não compartilhar fora de quem opera a migração. As proteções
que o código aplica:

- **Minimização na leitura**: colunas sensíveis do dump (senha/hash/token)
  são descartadas antes de virar IR e registradas em
  `droppedSensitiveColumns` só como `tabela.coluna`, sem valores.
- **Trava na validação**: chave sensível dentro de `data` é erro (seção 8.1),
  mesmo que algum caminho futuro tente colocá-la lá.
- **Evidência limpa**: evidência nunca aponta para `.env`; integração guarda
  só nomes de chave; `source` guarda só nome de projeto/arquivo, sem caminho
  absoluto da máquina de ninguém.
- **Artefato seguro para revisar**: o `loja.rhe` da análise nasce sem dados.

Relatórios e logs devem mascarar e-mail/documento ao exibir. Detalhes em
[Segurança e privacidade](seguranca-e-privacidade.md).

## 11. Exemplo JSON pequeno

Uma IR v1 mínima e coerente com o schema — loja declarada, uma regra, uma
página com uma seção, tokens, mapa de IDs e uma pergunta. Passa na validação
sem erros nem avisos:

```json
{
  "version": "store-ir/v1",
  "generatedAt": "2026-12-23T00:00:00.000Z",
  "store": { "name": "Loja Exemplo", "currency": "BRL", "locale": "pt-BR" },
  "redirects": [
    { "from": "/loja", "to": "/", "status": 301, "note": "URL legada." }
  ],
  "source": {
    "projectName": "loja-exemplo",
    "languages": ["PHP"],
    "frameworks": ["Laravel"],
    "filesScanned": 120,
    "filesSkipped": 8,
    "warnings": [],
    "readersUsed": ["laravel-ts", "blade-css-ts"]
  },
  "backend": {
    "routes": [
      {
        "id": "route:get:produtos",
        "method": "GET",
        "uri": "/produtos",
        "name": "produtos.index",
        "controller": "ProdutoController",
        "action": "index",
        "area": "storefront",
        "confidence": 0.95,
        "evidence": [
          { "file": "routes/web.php", "line": 12, "detail": "Route::get('/produtos')" }
        ]
      }
    ],
    "models": [],
    "tables": [],
    "codeUnits": [],
    "integrations": [
      {
        "id": "integration:mercado-pago",
        "name": "Mercado Pago",
        "category": "payment",
        "configKeys": ["mercadopago"],
        "confidence": 0.85,
        "evidence": [
          { "file": "config/services.php", "line": 5, "detail": "Chave mercadopago (valor não lido)" }
        ]
      }
    ]
  },
  "rules": [
    {
      "id": "rule:frete-gratis",
      "kind": "shipping",
      "title": "Frete grátis a partir de R$ 299",
      "condition": {
        "type": "subtotal_gte",
        "value": 299,
        "description": "Subtotal maior ou igual a R$ 299"
      },
      "effect": { "type": "free_shipping", "value": 0, "description": "Frete zerado" },
      "vtexHome": "Logística VTEX + promoção de frete grátis",
      "confidence": 0.9,
      "evidence": [
        { "file": "app/Services/FreteService.php", "line": 10, "detail": "Retorna frete 0 a partir de R$ 299" }
      ]
    }
  ],
  "presentation": {
    "pages": [
      {
        "id": "page:home",
        "type": "home",
        "view": "home",
        "url": "/",
        "title": "Loja Exemplo",
        "metaDescription": "Ofertas da semana",
        "h1": "Ofertas",
        "sectionIds": ["section:home:hero"],
        "classification": "generated-section",
        "rationale": "Página declarada na linguagem .rhe.",
        "confidence": 1,
        "evidence": [
          { "file": "loja.rhe", "line": 20, "detail": "Declarado na linguagem .rhe" }
        ]
      }
    ],
    "sections": [
      {
        "id": "section:home:hero",
        "pageId": "page:home",
        "name": "hero",
        "kind": "hero",
        "classification": "generated-section",
        "rationale": "Hero próprio da loja.",
        "headings": ["Ofertas"],
        "texts": ["Frete grátis acima de R$ 299"],
        "includes": [],
        "interactions": [],
        "confidence": 1,
        "evidence": [
          { "file": "loja.rhe", "line": 29, "detail": "Declarado na linguagem .rhe" }
        ]
      }
    ],
    "tokens": {
      "colors": { "cor-primaria": "#14532d" },
      "fonts": {},
      "radii": {},
      "spacing": {},
      "breakpoints": [768],
      "cssVariables": { "--cor-primaria": "#14532d" },
      "evidence": [
        { "file": "resources/css/app.css", "line": 2, "detail": "Variável --cor-primaria" }
      ]
    },
    "interactions": [
      {
        "kind": "search",
        "description": "Busca de produtos",
        "action": "/busca",
        "method": "GET",
        "fields": ["q"],
        "evidence": [
          { "file": "loja.rhe", "line": 41, "detail": "Declarado na linguagem .rhe" }
        ]
      }
    ],
    "seo": [
      { "url": "/", "title": "Loja Exemplo", "metaDescription": "Ofertas da semana", "pageId": "page:home" }
    ]
  },
  "idMap": {
    "entries": [
      {
        "sourceKind": "model",
        "sourceId": "Produto",
        "targetKind": "vtex:product+sku",
        "targetId": null,
        "strategy": "idempotente pelo id de origem"
      }
    ],
    "note": "Mapa origem-destino da migração."
  },
  "questions": [
    {
      "id": "q:relatorio-custom",
      "topic": "code:relatoriocustomservice",
      "question": "O que o RelatorioCustomService faz e qual o destino dele?",
      "reason": "Lógica sem sinal legível por heurística.",
      "confidence": 0.4,
      "evidence": [
        { "file": "app/Services/RelatorioCustomService.php", "line": 4, "detail": "Service Laravel" }
      ]
    }
  ]
}
```

## 12. Limites honestos

- A IR descreve a loja como especificação de migração; ela não executa regra
  nenhuma. Condição/efeito são intenção tipada para o gerador mapear no
  destino — tipo livre sem mapeamento conhecido é decisão humana, não
  conversão automática.
- Confiança é heurística determinística dos leitores (ou declaração humana),
  não probabilidade medida. O limiar de 0,6 organiza revisão e perguntas; não
  é garantia de correção acima dele.
- A validação confere contrato estrutural e as travas de segurança listadas;
  não confere completude da leitura (o que o leitor não viu não está na IR) —
  é para isso que existem evidência, perguntas e a conferência de paridade.
- v0 e v1 coexistem sem conversão automática entre elas; cada fluxo usa a
  sua versão.

Veja também: [Linguagem `.rhe`](linguagem-rhe.md) ·
[Primeiros passos](primeiros-passos.md) · [Arquitetura](arquitetura.md) ·
[Leitores](leitores.md) ·
[Geradores e importador](geradores-e-importador.md) ·
[CLI e API](cli-e-api.md) · [Guia de migração](guia-de-migracao.md) ·
[Prova real](prova-real.md) ·
[Perguntas frequentes](perguntas-frequentes.md)
