# Linguagem `.rhe` — referência completa

A linguagem `.rhe` é a forma legível e editável da Store IR v1 da
Sto**rhe**. A Store IR em JSON é o formato que leitores, geradores e o
importador trocam entre si; o arquivo `.rhe` descreve a mesma loja em uma
sintaxe declarativa própria, feita para ser lida por uma pessoa, revisada em
diff e versionada no Git.

Este documento é a referência da versão `rhe 1` implementada em
`src/rhe/parser.ts` (lexer e parser), `src/rhe/compile.ts` (checagem
semântica e geração da IR) e `src/rhe/decompile.ts` (IR → `.rhe` canônico).
Ele documenta somente o comportamento atual do código. Para o modelo que a
linguagem compila, veja [Store IR](store-ir.md); para começar a usar a
Sto**rhe**, veja [Primeiros passos](primeiros-passos.md) e o
[índice da documentação](../README.md).

## 1. Filosofia: declarativa, sem loops nem funções

Um arquivo `.rhe` **descreve** uma loja; ele não executa nada. Não há loops,
funções, variáveis, imports, aritmética nem lógica arbitrária — por desenho,
não por falta. O que existe é um conjunto fechado de blocos (`store`,
`rule`, `page`, `tokens`, …), atributos tipados e, dentro de regras,
condições tipadas sobre campos conhecidos e efeitos conhecidos.

Essa restrição é o que torna a especificação analisável estaticamente:

- O compilador sabe, antes de gerar qualquer coisa, se um campo de condição
  existe, se o tipo da comparação faz sentido e se um efeito é conhecido.
  Erro de digitação vira erro de compilação com linha e coluna, não regra
  errada em silêncio.
- Como não há computação escondida, duas especificações podem ser comparadas
  item a item, e a ida e volta `.rhe` → IR → `.rhe` pode ser provada
  idêntica por teste (seção 12). É essa previsibilidade que sustenta a
  conferência de paridade antes da virada de plataforma.
- O que a linguagem não expressa como condição/efeito conhecido não vira
  chute: usa a forma nomeada (`condition-type`/`effect-type`) com descrição
  humana ao lado (seção 8.4), ou vira uma `question` para um humano decidir.

A `.rhe` não é uma linguagem de programação pública nem um CMS: quem opera a
loja no dia a dia é a plataforma de destino. A linguagem é a especificação
da migração.

## 2. Fluxo: `check`, `compile` e `decompile`

```text
loja.rhe ──compile──▶ Store IR JSON (store-ir/v1) ──geradores──▶ destino
loja.rhe ◀─decompile─ Store IR JSON ◀──leitores── loja de origem
loja.rhe ──check────▶ só valida (não escreve arquivo)
```

Comandos reais, a partir da raiz do repositório (o script `cli` compila o
TypeScript antes de executar):

```bash
# Validar sem gerar nada. Exit code 0 se válido; diferente de 0 em erro,
# com a mensagem em pt-BR, linha, coluna e o trecho apontado.
npm run cli -- check examples/mini-loja.rhe

# Compilar .rhe → Store IR JSON. Sem --out, o JSON vai para a saída padrão.
npm run cli -- compile examples/mini-loja.rhe --out store-ir.json

# Descompilar Store IR JSON → .rhe canônico. Sem --out, o texto vai para a
# saída padrão. O arquivo precisa ser uma IR v1 (version "store-ir/v1").
npm run cli -- decompile demo-output-faststore/store-ir-v1.json --out loja.rhe
```

Detalhes do comportamento da CLI (`src/cli.ts`):

- `check` e `compile` usam o nome-base do arquivo `.rhe` como evidência
  padrão do que foi declarado nele (seção 6.2). Compilar
  `examples/mini-loja.rhe` gera evidências apontando para `mini-loja.rhe`.
- `compile` imprime um resumo com contagens (regras, páginas, seções,
  redirects) e confirma que a IR gerada é válida: a compilação só termina
  com sucesso se a IR passar em `validateStoreIrV1` (seção 11.8).
- `decompile` inclui os dados da IR (catálogo, clientes, pedidos) quando eles
  existem, para a ida e volta ser completa, e imprime um aviso de que o
  arquivo gerado é sensível nesse caso (seção 13).
- A análise da fatia FastStore emite um artefato `loja.rhe` junto dos demais
  artefatos: é a especificação da loja analisada **sem os dados** do banco,
  pronta para revisão humana (seção 12.3). Editou uma regra nesse arquivo?
  Recompile e gere de novo a partir da IR compilada.

Exemplo completo e comentado no repositório:
[`examples/mini-loja.rhe`](../examples/mini-loja.rhe). A seção 15 deste
documento traz outro exemplo completo, cobrindo todos os blocos de topo.

## 3. Anatomia de um arquivo `.rhe`

### 3.1 Cabeçalho de versão

Todo arquivo começa com o cabeçalho `rhe 1` — a palavra `rhe` seguida da
versão inteira da linguagem. Comentários podem vir antes dele. Sem o
cabeçalho, ou com versão não inteira, é erro de sintaxe; com uma versão
inteira diferente de `1`, é erro de versão não suportada (seção 14).

```rhe
rhe 1

store "Loja Exemplo" {
  currency BRL
  locale pt-BR
}
```

### 3.2 Comentários

Comentário começa com `#` e vai até o fim da linha, em qualquer posição fora
de um texto entre aspas. Dentro de aspas, `#` é caractere comum.

### 3.3 Textos e escapes

Textos usam aspas duplas e ocupam uma única linha. Os escapes reconhecidos
são exatamente quatro:

| Escape | Significado |
|---|---|
| `\"` | aspas duplas dentro do texto |
| `\\` | barra invertida |
| `\n` | quebra de linha no valor |
| `\t` | tabulação no valor |

Qualquer outro escape (por exemplo `\r` ou `\u`) é erro
(`Escape inválido "\x" em texto`), e texto sem aspas de fechamento na mesma
linha também é erro. Exemplo real, do bloco `tokens`:

```rhe
tokens {
  color cor-primaria "#14532d"
  font fonte-principal "\"Inter\", Arial, sans-serif"
  radius raio-borda "12px"
  spacing espacamento-secao "48px"
  breakpoint 768
  css "--cor-primaria" "#14532d"
  evidence "resources/css/app.css:2" "Variável --cor-primaria"
}
```

### 3.4 Números e percentual

Número é inteiro ou decimal com ponto, com sinal de menos opcional:
`768`, `299.00`, `0.9`, `-3`. Não há notação científica, separador de
milhar nem número começando com ponto (`.5` não é número). Um `%`
imediatamente após o número marca o valor como percentual: `10%`, `5%`. O
percentual é um atributo do valor numérico, e a camada semântica decide onde
ele é exigido (efeitos `discount`/`cashback`), aceito ou recusado: atributos
numéricos comuns (`confidence`, `price`, `breakpoint`, …) recusam número com
`%`.

### 3.5 Booleanos e `null`

Os identificadores `true` e `false` são valores booleanos. O identificador
`null` é o valor nulo; ele só tem uso semântico hoje em `target-id` do
`idmap` (seção 7.14). Em outros lugares, `null` onde se espera texto, número
ou booleano é erro de tipo.

### 3.6 Listas

Lista usa colchetes, com itens separados por vírgula: `[pix, boleto, cartao]`,
`["Ofertas"]`, `[categoria, preco_min, preco_max]`. Os itens são valores
(texto, número, booleano, identificador, `null` ou outra lista), mas os
atributos de lista da linguagem esperam lista de textos/identificadores e
recusam itens de outro tipo. A vírgula é separador decorativo: o parser a
ignora entre valores, então `[a b]` também é lido como lista de dois itens —
a forma canônica e a recomendada é com vírgula. Diferente dos atributos, uma
lista pode quebrar linhas.

### 3.7 Identificadores

Identificador começa com letra ou `_` e continua com letras, dígitos e `_`.
Hífen, ponto e barra são aceitos **internos**, quando seguidos de letra,
dígito ou `_`: `generated-section`, `cart.subtotal`, `pt-BR`,
`app/Services`, `cor-primaria`, `price-promo` são identificadores únicos.
Um hífen no fim, ou dois separadores seguidos, encerra o identificador.
Identificador não começa com dígito: nomes e ids que começam com número vão
entre aspas (é o caso dos registros do bloco `data`: `product "1"`).

Onde um atributo espera texto, identificador e texto entre aspas são ambos
aceitos e equivalem ao mesmo valor (`currency BRL` e `currency "BRL"` geram
o mesmo). As exceções são os lugares que exigem texto entre aspas de forma
explícita: o nome da loja, as URLs de `page`/`seo`/`route`/`redirect`, a
referência de `evidence`, `warning`, e a comparação com campo de texto em
condição (seção 8.2).

### 3.8 Atributo ocupa uma linha; blocos usam `{ }`

A linguagem não tem separador de instrução. A regra que torna isso
previsível: **os valores de um atributo são consumidos somente na mesma
linha da palavra inicial**. Blocos `{ ... }` e listas `[ ... ]` podem
quebrar linhas livremente. Isso permite tanto a forma espaçada quanto um
bloco inteiro em uma linha:

```rhe
store "Loja" { currency BRL locale pt-BR }
```

Nesse bloco de uma linha, o parser para de consumir os valores de `currency`
ao encontrar `locale`, porque `locale` é uma palavra conhecida de início de
instrução. Consequência prática: um valor solto que coincida com uma palavra
de atributo conhecida (por exemplo um item de lista fora de colchetes) pode
encerrar o atributo anterior. Dentro de listas e entre aspas isso não
acontece. Na dúvida, um atributo por linha, como nos exemplos deste
documento e na forma canônica do descompilador.

O sinal de igual é decorativo onde aparece nos efeitos (`then shipping = 0`):
o parser o lê como um valor identificador `"="` e o compilador de efeitos o
descarta. Fora de `then`, `=` conta como valor e normalmente provoca erro de
aridade ou de tipo — não use `=` em atributos comuns.

## 4. Gramática (EBNF)

A gramática abaixo é derivada do parser real (`src/rhe/parser.ts`). O parser
é genérico: ele reconhece declarações, blocos e atributos sem saber o
significado de cada um. Quem impõe quais blocos existem, quais atributos cada
bloco aceita e os tipos é a camada semântica (`src/rhe/compile.ts`), descrita
nas seções 6 a 9. Ou seja: passar na gramática é necessário, mas não
suficiente, para compilar.

```ebnf
arquivo        = { comentario | linha-em-branco } , "rhe" , versao ,
                 { declaracao } ;
versao         = inteiro ;                       (* só "1" é suportado *)

declaracao     = bloco-nomeado | redirect | atributo ;
bloco-nomeado  = palavra , [ nome-ou-rotulo , [ nome-ou-rotulo ] ] ,
                 "{" , { declaracao | when } , "}" ;
nome-ou-rotulo = identificador | texto ;
redirect       = "redirect" , texto , "->" , texto , numero ,
                 [ "{" , { declaracao } , "}" ] ;
atributo       = palavra , { valor } , [ "{" , { declaracao } , "}" ] ;
                 (* valores só na mesma linha da palavra inicial;
                    vírgulas entre valores são ignoradas *)

when           = "when" , expressao ;
expressao      = expressao-or ;
expressao-or   = expressao-and , { "or" , expressao-and } ;
expressao-and  = expressao-unaria , { "and" , expressao-unaria } ;
expressao-unaria
               = "not" , expressao-unaria
               | "(" , expressao , ")"
               | campo , [ operador , valor ] ;
campo          = identificador ;   (* ex.: cart.subtotal — ver seção 8.1 *)
operador       = "==" | "!=" | ">=" | "<=" | ">" | "<" ;

valor          = texto | numero [ "%" ] | "true" | "false" | "null"
               | identificador | lista | "=" ;
lista          = "[" , { valor } , "]" ;   (* vírgulas ignoradas *)
texto          = '"' , { caractere | escape } , '"' ;
escape         = '\"' | "\\" | "\n" | "\t" ;
numero         = [ "-" ] , digito , { digito } ,
                 [ "." , digito , { digito } ] ;
identificador  = ( letra | "_" ) , { letra | digito | "_" } ,
                 { ( "-" | "." | "/" ) ,
                   ( letra | digito | "_" ) , { letra | digito | "_" } } ;
palavra        = identificador ;
comentario     = "#" , { qualquer-caractere-exceto-quebra-de-linha } ;
```

Observações que a EBNF não mostra sozinha:

- `when` só é reconhecido dentro de um bloco (na prática, dentro de
  `rule`). No topo do arquivo, `when` é um bloco desconhecido.
- `redirect` só tem a forma especial no topo do arquivo.
- O nome/rótulo de um bloco só é reconhecido quando o `{` vem logo depois
  dele (ou depois de um segundo nome/rótulo) na mesma linha. É assim que
  `page home "/" { ... }` (nome + URL), `route GET "/produtos" { ... }`
  (método + URI) e `column id bigint { ... }` (nome + tipo) são lidos. Sem
  o `{`, a mesma linha seria lida como atributo com valores.
- Um atributo pode ter bloco no fim (`columns { ... }` dentro de `mapping`,
  por exemplo). A camada semântica decide se aquilo é bloco ou atributo:
  atributo comum com bloco é erro (`"x" em ... é atributo, não bloco`).


## 5. Visão geral dos blocos de topo

Estes são todos os blocos aceitos no topo do arquivo. Qualquer outra palavra
é erro de bloco desconhecido, com a lista dos válidos na mensagem.

| Bloco | O que declara | Onde cai na IR |
|---|---|---|
| `store "Nome"` | identidade da loja (moeda, locale) | `store` |
| `source` | metadados da leitura que gerou a especificação | `source` (+ `generatedAt`) |
| `rule nome` | regra de negócio como intenção (condição → efeito) | `rules[]` |
| `page nome "/url"` | página, com `section` e `interaction` aninhadas | `presentation.pages[]` (+ `sections[]`, `interactions[]`) |
| `interaction tipo` | interação global (busca, newsletter…) | `presentation.interactions[]` |
| `tokens` | tokens visuais (cores, fontes, espaçamentos…) | `presentation.tokens` |
| `integration nome` | integração externa (só nomes de chave, nunca valores) | `backend.integrations[]` |
| `question nome` | pergunta pendente para um humano | `questions[]` |
| `redirect "/a" -> "/b" 301` | redirect declarado | `redirects[]` |
| `seo "/url"` | SEO explícito de uma página | `presentation.seo[]` |
| `route GET "/caminho"` | rota do backend de origem | `backend.routes[]` |
| `model Nome` | model do backend, com relacionamentos | `backend.models[]` |
| `table nome` | tabela, com `column` aninhadas | `backend.tables[]` |
| `code Nome` | unidade de código (controller/service) com métodos | `backend.codeUnits[]` |
| `idmap` | mapa de IDs origem → destino | `idMap` |
| `data` | dados reais lidos do banco de origem | `data` |

A ordem dos blocos no arquivo é livre; a IR é montada por tipo de bloco. A
forma canônica do descompilador usa uma ordem fixa (seção 12.1). Nenhum bloco
é obrigatório para compilar — nem `store`: um arquivo só com `rhe 1` compila
para uma IR vazia e válida, com os padrões da seção 9. Na prática, uma
especificação de loja declara pelo menos `store`, regras e páginas.

Blocos únicos — declarar duas vezes é erro: `store`, `tokens`, `idmap`,
`data`. O bloco `source` não tem essa trava: se repetido, o último vence
(inclusive o `generated-at`). `seo` e `interaction` globais podem se repetir
sem checagem de duplicidade. Os demais blocos nomeados têm checagem de
duplicidade por id (seção 11.7).

## 6. Atributos comuns: `id`, `confidence` e `evidence`

Quase todo bloco que vira um item da IR aceita três atributos comuns. As
tabelas da seção 7 indicam, bloco a bloco, se eles valem ali.

### 6.1 `id`

Texto com o identificador exato do item na IR. Sem `id`, o compilador gera um
a partir do nome do bloco (seção 9.3). Declarar `id` é o que o descompilador
faz sempre, para a ida e volta preservar os ids originais mesmo quando o nome
do bloco foi saneado para caber na sintaxe. Nos registros do bloco `data`
(`category`, `product`, …) o id é o rótulo do bloco (`product "1"`); um
atributo `id` ali é aceito pela gramática de atributos, mas ignorado — o
rótulo manda.

### 6.2 `confidence` e `evidence`

| Atributo | Tipo | Obrigatório | Padrão |
|---|---|---|---|
| `confidence` | número de 0 a 1 (sem `%`) | não | `1` |
| `evidence` | `evidence "arquivo:linha"` + detalhe opcional entre aspas; repetível | não | a linha do próprio `.rhe` |

Semântica:

- `confidence` expressa o quanto se confia naquela conclusão. O padrão `1`
  significa “declarado por humano neste arquivo”. Leitores automáticos
  emitem valores menores quando a detecção é heurística. Fora do intervalo
  0–1 é erro de compilação. O limiar de 0,6 tem efeito na validação da IR:
  seção abaixo dele gera aviso; regra abaixo dele sem pergunta correspondente
  é erro (ver [Store IR](store-ir.md)).
- `evidence` aponta de onde a conclusão veio: caminho relativo do arquivo de
  origem e linha, no formato `"arquivo:linha"`, com um detalhe opcional em
  texto. Sem detalhe, o detalhe padrão é
  `Evidência declarada na linguagem .rhe`. Formato diferente de
  `arquivo:linha` é erro.
- Sem nenhum `evidence` declarado, a evidência gerada é a própria declaração:
  arquivo = nome do `.rhe` sendo compilado (ou `loja.rhe` quando compilado
  via API sem nome), linha = linha onde o bloco começa, detalhe =
  `Declarado na linguagem .rhe`. Para itens aninhados (coluna, método,
  relacionamento, mapping, interação), vale a linha do item aninhado.
- Evidência nunca deve apontar para arquivo `.env`: a validação final da IR
  recusa (seção 11.8). Valores de segredo não entram na linguagem — em
  `integration`, por exemplo, só entram nomes de chave de config.

Exceções: `store`, `source`, `redirect`, `seo`, `idmap` e o bloco `data` em
si não aceitam `confidence`/`evidence` (os registros dentro de `data`
aceitam). `interaction` e `tokens` aceitam `evidence`, mas não `id` nem
`confidence` — interação não tem id nem confiança na IR, e tokens têm só
evidência.

## 7. Referência dos blocos

Nas tabelas: **Tipo** é o tipo esperado do valor; **Obrigatório** indica se
a ausência é erro; **Padrão** é o que o compilador usa quando o atributo não
é declarado. “Texto” aceita identificador ou texto entre aspas, salvo
indicação contrária. Atributo de valor único repetido é erro; os repetíveis
estão marcados como tal. Atributo desconhecido em um bloco é erro, com a
lista dos válidos na mensagem.

### 7.1 `store "Nome"` — identidade da loja

O nome da loja é o rótulo entre aspas do bloco e é obrigatório.

```rhe
store "Loja Exemplo" {
  currency BRL
  locale pt-BR
}
```

| Atributo | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `currency` | texto | não | `BRL` | `store.currency` |
| `locale` | texto | não | `pt-BR` | `store.locale` |

A validação final exige moeda como código ISO de 3 letras maiúsculas
(`BRL`) e locale no formato `pt-BR` (duas letras minúsculas, hífen, duas
maiúsculas); fora disso, a IR é inválida e a compilação falha (seção 11.8).
Sem bloco `store`, a IR simplesmente não tem `store` — leitores automáticos
não preenchem esse bloco; ele existe quando declarado na linguagem.

### 7.2 `source` — metadados da leitura

Descreve a leitura que produziu a especificação. É emitido pelo
descompilador; ao escrever à mão, pode ser omitido (valem os padrões).

```rhe
source {
  project "loja-exemplo"
  languages [PHP, TypeScript]
  frameworks [Laravel]
  files-scanned 120
  files-skipped 8
  readers [laravel-ts, blade-css-ts]
}
```

| Atributo | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `project` | texto | não | `loja` (ou o nome da loja em slug, sem `source`) | `source.projectName` |
| `languages` | lista de textos | não | `[]` | `source.languages` |
| `frameworks` | lista de textos | não | `[]` | `source.frameworks` |
| `files-scanned` | número | não | `0` | `source.filesScanned` |
| `files-skipped` | número | não | `0` | `source.filesSkipped` |
| `readers` | lista de textos | não | `[rhe]` | `source.readersUsed` |
| `warning` | texto entre aspas; repetível | não | — | `source.warnings[]` |
| `generated-at` | texto | não | instante da compilação (ISO) | `generatedAt` da IR |

`generated-at` é o que permite a ida e volta preservar o `generatedAt`
original da IR em vez de carimbar a hora da recompilação.

### 7.3 `rule nome` — regra de negócio como intenção

Regra é intenção: condição (`when` ou `condition-type`) → efeito (`then` ou
`effect-type`), com o destino sugerido na plataforma (`vtex`). Condição e
efeito são opcionais na sintaxe — uma regra só com título compila —, mas uma
regra útil declara os dois. As seções 8.1 a 8.4 detalham condições e efeitos.

```rhe
rule frete_gratis {
  kind shipping
  title "Frete grátis a partir de R$ 299"
  when cart.subtotal >= 299.00 and customer.loggedIn
  then shipping = 0
  vtex "Logística VTEX + promoção de frete grátis"
  confidence 0.9
  evidence "app/Services/FreteService.php:10" "Retorna frete 0 a partir de R$ 299"
}
```

| Atributo | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `id` | texto | não | `rule:<nome-em-slug>` | `id` |
| `kind` | enum de regra (seção 10) | não | `other` | `kind` |
| `title` | texto | não | nome humanizado | `title` |
| `when` | expressão de condição | não | — | `condition` |
| `condition-type` | texto (nome livre) | não | — | `condition.type` |
| `condition-value` | número ou texto | não | — | `condition.value` |
| `condition` | texto | não | descrição gerada | `condition.description` |
| `then` | efeito conhecido | não | — | `effect` |
| `effect-type` | texto (nome livre) | não | — | `effect.type` |
| `effect-value` | número ou texto | não | — | `effect.value` |
| `effect` | texto | não | descrição gerada | `effect.description` |
| `vtex` | texto | não | `A definir na migração (revisar destino na plataforma)` | `vtexHome` |
| `confidence` | número 0–1 | não | `1` | `confidence` |
| `evidence` | repetível | não | linha do `.rhe` | `evidence[]` |

`when` e `condition-type` juntos são erro; `then` e `effect-type` juntos
também. `condition-value` sem `condition-type` é ignorado, e o mesmo vale
para `effect-value` sem `effect-type`.

### 7.4 `page nome "/url"` — página, com seções e interações

O nome é obrigatório; a URL entre aspas é opcional. Dentro da página vão
blocos `section` e `interaction` aninhados (seções 7.5 e 7.6). As
interações declaradas dentro de uma página são compiladas para a lista
global `presentation.interactions` da IR — na IR, interação de página e
interação global moram no mesmo lugar; já as interações dentro de uma
`section` ficam dentro da seção.

```rhe
page home "/" {
  type home
  view "home"
  title "Loja Exemplo"
  meta "Ofertas da semana"
  h1 "Ofertas"
  class generated-section
  analytics [view_item_list]

  section hero {
    kind hero
    class generated-section
    headings ["Ofertas"]
    texts ["Frete grátis acima de R$ 299"]
    rationale "Hero próprio da loja."
  }

  section newsletter {
    kind newsletter
    class content
    interaction newsletter {
      description "Assinatura de newsletter"
      action "/newsletter"
      method POST
      fields [email]
    }
  }
}
```

| Atributo | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `id` | texto | não | `page:<nome-em-slug>` | `id` |
| `type` | enum de página (seção 10) | não | inferido do nome/URL (seção 9.2) | `type` |
| `view` | texto | não | nome do bloco | `view` |
| `route-name` | texto | não | — (omitido) | `routeName` |
| `layout` | texto | não | — (omitido) | `layout` |
| `title` | texto | não | — (omitido) | `title` |
| `meta` | texto | não | — (omitido) | `metaDescription` |
| `h1` | texto | não | — (omitido) | `h1` |
| `class` | enum de classificação (seção 10) | não | `discard` para checkout/admin; `generated-section` nos demais | `classification` |
| `rationale` | texto | não | `Página declarada na linguagem .rhe.` | `rationale` |
| `analytics` | lista de textos | não | — (omitido) | `analyticsEvents` |
| `section` | bloco; repetível | não | — | `sectionIds` + `presentation.sections[]` |
| `interaction` | bloco; repetível | não | — | `presentation.interactions[]` |
| `confidence` | número 0–1 | não | `1` | `confidence` |
| `evidence` | repetível | não | linha do `.rhe` | `evidence[]` |

Duas páginas com o mesmo id ou com a mesma URL são erro de duplicidade
(seção 11.7). Seções duplicadas dentro da mesma página (mesmo id gerado ou
declarado) também são erro.

### 7.5 `section nome` — seção dentro de página

Seção só existe dentro de `page`. O nome é obrigatório.

| Atributo | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `id` | texto | não | `section:<página>:<nome-em-slug>` | `id` |
| `name` | texto | não | nome do bloco | `name` |
| `kind` | texto livre ou classificação | não | nome do bloco | `kind` e/ou `classification` |
| `semantic-kind` | texto livre | não | — | `kind` |
| `class` | enum de classificação (seção 10) | não | `generated-section` | `classification` |
| `rationale` | texto | não | `Seção declarada na linguagem .rhe.` | `rationale` |
| `headings` | lista de textos | não | `[]` | `headings` |
| `texts` | lista de textos | não | `[]` | `texts` |
| `includes` | lista de textos | não | `[]` | `includes` |
| `reuse` | booleano | não | — (omitido) | `candidateReuse` |
| `reuse-note` | texto | não | — (omitido) | `reuseNote` |
| `interaction` | bloco; repetível | não | — | `interactions[]` da seção |
| `confidence` | número 0–1 | não | `1` | `confidence` |
| `evidence` | repetível | não | linha do `.rhe` | `evidence[]` |

O atributo `kind` da seção tem papel duplo, para aceitar tanto a forma
escrita à mão quanto a emitida por leitores: se o valor de `kind` for uma
das classificações (`native`, `generated-section`, `custom-component`,
`content`, `discard`), ele define a `classification`; senão, define o `kind`
semântico da seção (`hero`, `product-shelf`, `filters`, … — texto livre, sem
enum). `semantic-kind` também define o `kind` semântico; se `kind` semântico
e `semantic-kind` aparecerem juntos, o `kind` vence. `kind` com valor de
classificação conflitante com um `class` declarado é erro. O descompilador
emite sempre os dois de forma explícita: `kind <semântico>` e
`class <classificação>`.

`reuse`/`reuse-note` registram se o componente de origem é candidato a
reaproveitamento direto no destino (componente React de origem, por exemplo)
em vez de regenerado a partir da especificação.

### 7.6 `interaction tipo` — interação global ou aninhada

O “nome” do bloco é o tipo da interação e precisa ser um dos valores do enum
(seção 10): `form`, `filter`, `search`, `add-to-cart`, `variation`,
`shipping-calculator`, `newsletter`, `navigation`, `other`. Tipo fora do
enum é erro. Interação pode ser declarada no topo (global), dentro de `page`
(compila para a lista global) ou dentro de `section` (fica na seção).

```rhe
interaction search {
  description "Busca de produtos"
  action "/busca"
  method GET
  fields [q]
}
```

| Atributo | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `description` | texto | não | tipo humanizado | `description` |
| `action` | texto | não | — (omitido) | `action` |
| `method` | texto | não | — (omitido) | `method` |
| `fields` | lista de textos | não | `[]` | `fields` |
| `evidence` | repetível | não | linha do `.rhe` | `evidence[]` |

### 7.7 `tokens` — tokens visuais

Bloco único, sem nome. Cada entrada é `grupo nome "valor"`, repetível por
grupo; repetir o mesmo nome no mesmo grupo sobrescreve o valor anterior.
`breakpoint` é a exceção: um número de pixels por linha, repetível, e a
ordem é preservada em lista.

| Atributo | Forma | Repetível | Campo na IR |
|---|---|---|---|
| `color` | `color nome "valor"` | sim | `tokens.colors[nome]` |
| `font` | `font nome "valor"` | sim | `tokens.fonts[nome]` |
| `radius` | `radius nome "valor"` | sim | `tokens.radii[nome]` |
| `spacing` | `spacing nome "valor"` | sim | `tokens.spacing[nome]` |
| `breakpoint` | `breakpoint 768` | sim | `tokens.breakpoints[]` |
| `css` | `css "--variavel" "valor"` | sim | `tokens.cssVariables[nome]` |
| `evidence` | repetível | sim | `tokens.evidence[]` |

O nome do token pode ser identificador ou texto entre aspas (variável CSS
começa com `--`, então vai entre aspas); o valor precisa ser texto entre
aspas. Sem bloco `tokens`, a IR recebe tokens vazios com evidência
`Sem tokens declarados na linguagem .rhe` na linha 1 do arquivo.

### 7.8 `integration nome` — integração externa

```rhe
integration mercado_pago {
  name "Mercado Pago"
  category payment
  config [mercadopago]
  confidence 0.85
  evidence "config/services.php:5" "Chave mercadopago (valor não lido)"
}
```

| Atributo | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `id` | texto | não | `integration:<nome-em-slug>` | `id` |
| `name` | texto | não | nome humanizado | `name` |
| `category` | enum de categoria (seção 10) | não | `other` | `category` |
| `config` | lista de textos | não | `[]` | `configKeys` |
| `confidence` | número 0–1 | não | `1` | `confidence` |
| `evidence` | repetível | não | linha do `.rhe` | `evidence[]` |

`config` guarda **só nomes de chave** de configuração/dependência — nunca
valores, nunca segredo.

### 7.9 `question nome` — pergunta para humano

O que o motor não decide sozinho vira pergunta, com o porquê. O atributo
`ask` é o único obrigatório de verdade entre os blocos nomeados: pergunta sem
`ask` é erro.

```rhe
question relatorio_custom {
  topic "code:relatoriocustomservice"
  ask "O que o RelatorioCustomService faz e qual o destino dele?"
  reason "Lógica sem sinal legível por heurística."
  confidence 0.4
  evidence "app/Services/RelatorioCustomService.php:4" "Service Laravel"
}
```

| Atributo | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `id` | texto | não | `q:<nome-em-slug>` | `id` |
| `topic` | texto | não | nome em slug | `topic` |
| `ask` | texto | **sim** | — | `question` |
| `reason` | texto | não | `Decisão humana necessária.` | `reason` |
| `confidence` | número 0–1 | não | `1` | `confidence` |
| `evidence` | repetível | não | linha do `.rhe` | `evidence[]` |

O `topic` liga a pergunta ao item que a motivou. Em especial, uma regra com
confiança abaixo de 0,6 precisa de uma pergunta cujo `topic` seja o id da
regra, senão a IR é inválida (seção 11.8).

### 7.10 `redirect "/origem" -> "/destino" 301` — redirect declarado

Forma especial de uma linha, com bloco opcional só para a nota:

```rhe
redirect "/loja" -> "/" 301 {
  note "URL legada."
}
```

| Parte | Tipo | Obrigatório | Campo na IR |
|---|---|---|---|
| origem | texto entre aspas | sim | `from` |
| `->` | literal | sim | — |
| destino | texto entre aspas | sim | `to` |
| status | número | sim | `status` |
| `note` (no bloco) | texto | não | `note` |

A validação final exige origem e destino como caminhos absolutos começando
com `/`, origem diferente do destino, status entre 301, 302, 307 e 308, e
origem não repetida. Redirect declarado por humano tem precedência sobre o
redirect heurístico que o gerador derivaria da mesma origem.

### 7.11 `seo "/url"` — SEO explícito

A URL entre aspas é obrigatória.

```rhe
seo "/" {
  title "Loja Exemplo"
  meta "Ofertas da semana"
  page "page:home"
}
```

| Atributo | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `title` | texto | não | — (omitido) | `title` |
| `meta` | texto | não | — (omitido) | `metaDescription` |
| `page` | texto (id da página) | não | `""` (vazio) | `pageId` |

Se nenhum bloco `seo` for declarado, a lista de SEO da IR é derivada das
páginas que têm URL, usando `title`/`meta` da própria página. Se houver pelo
menos um bloco `seo`, vale só o que foi declarado — a derivação não mistura.
A compilação não confere se o `pageId` existe entre as páginas; confira o id
ao escrever à mão.

### 7.12 `route GET "/caminho"` — rota do backend

Método (identificador) e URI (texto entre aspas) são obrigatórios no
cabeçalho do bloco.

```rhe
route GET "/produtos" {
  route-name "produtos.index"
  controller "ProdutoController"
  action "index"
  area storefront
  confidence 0.95
  evidence "routes/web.php:12" "Route::get('/produtos')"
}
```

| Atributo | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `id` | texto | não | `route:<método-minúsculo>:<uri-em-slug>` | `id` |
| `route-name` | texto | não | — (omitido) | `name` |
| `controller` | texto | não | — (omitido) | `controller` |
| `action` | texto | não | — (omitido) | `action` |
| `area` | enum de área (seção 10) | não | `storefront` | `area` |
| `confidence` | número 0–1 | não | `1` | `confidence` |
| `evidence` | repetível | não | linha do `.rhe` | `evidence[]` |

O método não é validado contra uma lista: `GET`, `POST` e qualquer outro
identificador são aceitos como escritos. Rota repetida (mesmo método + URI)
é erro de duplicidade na compilação.

### 7.13 `model Nome`, `table nome`/`column` e `code Nome`/`method`

Inventário do backend de origem. Esses blocos nascem normalmente do
descompilador (leitores), mas a sintaxe completa está aqui para revisão e
edição.

```rhe
model Produto {
  table "produtos"
  inferred false
  fillable [nome, preco, estoque]
  cast preco decimal
  relationship categoria belongsTo Categoria
  confidence 0.95
  evidence "app/Models/Produto.php:8" "Model Produto"
}
```

| Atributo de `model` | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `id` | texto | não | `model:<nome-em-slug>` | `id` |
| `table` | texto | não | nome em slug (sem pluralizar) | `table` |
| `inferred` | booleano | não | `false` | `tableInferred` |
| `fillable` | lista de textos | não | `[]` | `fillable` |
| `cast` | `cast campo tipo`; repetível | não | — | `casts[campo]` |
| `relationship` | `relationship metodo tipo Alvo`; repetível, bloco opcional só com `evidence` | não | — | `relationships[]` |
| `confidence` | número 0–1 | não | `1` | `confidence` |
| `evidence` | repetível | não | linha do `.rhe` | `evidence[]` |

Em `cast`, campo é identificador e tipo é identificador ou texto. Em
`relationship`, método, tipo e alvo são identificadores (por exemplo
`categoria belongsTo Categoria`); o bloco opcional do relacionamento só
aceita `evidence`. Sem bloco, a evidência do relacionamento é a linha da
declaração.

```rhe
table produtos {
  column id bigint {
    unique true
    evidence "database/migrations/cria_produtos.php:14" "id"
  }
  column nome string {
    nullable false
    evidence "database/migrations/cria_produtos.php:15" "nome"
  }
  confidence 0.95
  evidence "database/migrations/cria_produtos.php:13" "Schema::create produtos"
}
```

`table` aceita `id`, `confidence`, `evidence` e blocos `column` repetíveis.
Cada coluna é `column nome tipo { ... }` — o bloco é necessário para o nome
ser reconhecido; o tipo pode ser omitido (`column nome { ... }`), e aí vale
`string`.

| Atributo de `column` | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `nullable` | booleano | não | `false` | `nullable` |
| `unique` | booleano | não | `false` | `unique` |
| `default` | texto | não | — (omitido) | `default` |
| `evidence` | repetível | não | linha da coluna | `evidence[]` |

```rhe
code FreteService {
  kind service
  method calcular {
    visibility public
    params "cep, peso"
    returns "float"
    signals [frete, cep]
    evidence "app/Services/FreteService.php:14" "function calcular"
  }
  confidence 0.9
  evidence "app/Services/FreteService.php:5" "class FreteService"
}
```

| Atributo de `code` | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `id` | texto | não | `code:<nome-em-slug>` | `id` |
| `kind` | `controller` ou `service` | não | `service` | `kind` |
| `method` | bloco; repetível | não | — | `methods[]` |
| `confidence` | número 0–1 | não | `1` | `confidence` |
| `evidence` | repetível | não | linha do `.rhe` | `evidence[]` |

| Atributo de `method` | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `visibility` | texto | não | `public` | `visibility` |
| `params` | texto | não | `""` (vazio) | `params` |
| `returns` | texto | não | — (omitido) | `returnType` |
| `view` | texto | não | — (omitido) | `returnsView` |
| `signals` | lista de textos | não | `[]` | `signals` |
| `evidence` | repetível | não | linha do método | `evidence[]` |

### 7.14 `idmap`/`entry` — mapa de IDs origem → destino

Bloco único. Cada `entry` liga um registro de origem ao seu correspondente
no destino, com a estratégia de idempotência da importação (rodar de novo
atualiza, não duplica).

```rhe
idmap {
  note "Mapa origem-destino da migração."
  entry {
    source-kind "model"
    source-id "Produto"
    target-kind "vtex:product+sku"
    target-id null
    strategy "idempotente pelo id de origem"
  }
}
```

| Atributo | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `note` (no `idmap`) | texto | não | nota padrão sobre idempotência | `idMap.note` |
| `source-kind` (na `entry`) | texto | **sim** | — | `sourceKind` |
| `source-id` (na `entry`) | texto | **sim** | — | `sourceId` |
| `target-kind` (na `entry`) | texto | **sim** | — | `targetKind` |
| `target-id` (na `entry`) | texto ou `null` | não | `null` | `targetId` |
| `strategy` (na `entry`) | texto | **sim** | — | `strategy` |

`target-id` nasce `null` e é preenchido pela importação real. Sem bloco
`idmap`, a IR recebe mapa vazio com a nota padrão. Entradas duplicadas para o
mesmo `source-kind:source-id`, ou sem `strategy`, são recusadas na validação
final. Detalhes em [Store IR](store-ir.md) e
[Geradores e importador](geradores-e-importador.md).

### 7.15 `data` — dados reais do banco de origem

Bloco único e **sensível**: contém registros reais (catálogo, clientes,
pedidos). Veja a seção 13 antes de versionar um arquivo com `data`. Os
sub-blocos são `mapping` (como cada entidade foi mapeada da tabela de origem)
e os registros `category`, `product`, `sku`, `customer`, `coupon` e
`order` (com `item` aninhado). O id de cada registro é o rótulo entre aspas
do bloco.

```rhe
data {
  source-file "dump.sql"
  tables 7
  rows 25
  dropped [clientes.senha_hash]
  warning "Exemplo fictício para documentação."
  mapping {
    entity "products"
    table "produtos"
    columns {
      id id
      name nome
      price preco
    }
    confidence 0.9
    evidence "dump.sql:40" "Tabela produtos mapeada"
  }
  category "1" {
    name "Camisetas"
    slug "camisetas"
    confidence 0.9
    evidence "dump.sql:50" "INSERT categorias"
  }
  product "1" {
    name "Camiseta Básica"
    slug "camiseta-basica"
    category "1"
    price 59.90
    stock 10
    confidence 0.9
    evidence "dump.sql:60" "INSERT produtos"
  }
  sku "1" {
    product "1"
    name "Camiseta Básica P"
    ref "CAM-P"
    price 59.90
    stock 4
    synthesized false
    confidence 0.9
    evidence "dump.sql:70" "INSERT variacoes"
  }
  customer "1" {
    name "Cliente Exemplo"
    email "cliente@exemplo.com.br"
    confidence 0.9
    evidence "dump.sql:80" "INSERT clientes"
  }
  coupon "1" {
    code "BEMVINDO10"
    percent 10
    confidence 0.9
    evidence "dump.sql:90" "INSERT cupons"
  }
  order "1" {
    customer "1"
    status "pago"
    total 59.90
    discount 0
    shipping 0
    created-at "2026-12-01T10:00:00Z"
    item "1" {
      product "1"
      sku "1"
      name "Camiseta Básica P"
      quantity 1
      unit-price 59.90
    }
    confidence 0.9
    evidence "dump.sql:100" "INSERT pedidos"
  }
}
```

Cabeçalho do bloco `data`:

| Atributo | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `source-file` | texto | não | nome do arquivo `.rhe` | `data.source.file` |
| `tables` | número | não | `0` | `data.source.tablesFound` |
| `rows` | número | não | `0` | `data.source.rowsRead` |
| `dropped` | lista de textos | não | `[]` | `data.source.droppedSensitiveColumns` |
| `warning` | texto entre aspas; repetível | não | — | `data.warnings[]` |

`dropped` lista as colunas sensíveis descartadas na leitura do dump
(`tabela.coluna`, sem valores) — senha/hash/token nunca entram na IR nem na
linguagem. As contagens `data.counts` da IR são calculadas dos registros
declarados; não são escritas no `.rhe`.

`mapping` (repetível):

| Atributo | Tipo | Obrigatório | Padrão | Campo na IR |
|---|---|---|---|---|
| `entity` | texto | não | `""` (vazio) | `entity` |
| `table` | texto | não | `""` (vazio) | `table` |
| `columns` | bloco `campo coluna_de_origem`, uma por linha | não | `{}` | `columns` |
| `confidence` | número 0–1 | não | `1` | `confidence` |
| `evidence` | repetível | não | linha do `mapping` | `evidence[]` |

Registros — todos aceitam `confidence` e `evidence` (padrões da seção 6.2),
além dos atributos abaixo. Campos de texto sem padrão declarado compilam
como `""` quando ausentes; a validação final pega referências quebradas
importantes (SKU sem produto, por exemplo — seção 11.8).

| Registro | Atributos (tipo → campo na IR) |
|---|---|
| `category "id"` | `name` texto → `name`; `slug` texto → `slug` (omitido se ausente); `parent` texto → `parentId` (omitido se ausente) |
| `product "id"` | `name` → `name`; `slug` → `slug`; `description` → `description`; `category` → `categoryId`; `price` número → `price` (padrão `0`); `price-promo` número → `pricePromo` (omitido se ausente); `stock` número → `stock` (padrão `0`); `image` → `image` |
| `sku "id"` | `product` → `productId`; `name` → `name`; `ref` → `refId`; `price` número → `price` (omitido se ausente); `stock` número → `stock` (omitido se ausente); `synthesized` booleano → `synthesized` (padrão `false`) |
| `customer "id"` | `name` → `name`; `email` → `email`; `document` → `document` (omitido se ausente); `phone` → `phone` (omitido se ausente) |
| `coupon "id"` | `code` → `code`; `percent` número → `percent` (omitido se ausente); `amount` número → `amount` (omitido se ausente); `expires` texto → `expiresAt` (omitido se ausente) |
| `order "id"` | `customer` → `customerId` (omitido se ausente); `status` → `status` (padrão `unknown`); `total` número → `total` (padrão `0`); `discount` número → `discount` (padrão `0`); `shipping` número → `shipping` (padrão `0`); `created-at` texto → `createdAt` (omitido se ausente); `item` bloco repetível → `items[]` |
| `item "id"` (dentro de `order`) | `product` → `productId`; `sku` → `skuId`; `name` → `name`; `quantity` número → `quantity` (padrão `1`); `unit-price` número → `unitPrice` (padrão `0`). Item não tem `confidence`/`evidence` próprios; o `orderId` vem do pedido pai |


## 8. Regras em detalhe: condições e efeitos

### 8.1 Campos de condição (os 17 campos tipados)

Uma condição `when` só pode ler estes campos, cada um com tipo fixo. Campo
fora da lista é erro de compilação, com a lista dos válidos na mensagem.

| Campo | Tipo | Leitura |
|---|---|---|
| `cart.subtotal` | dinheiro | subtotal do carrinho |
| `cart.total` | dinheiro | total do carrinho |
| `cart.items` | número | quantidade de itens no carrinho |
| `cart.coupon` | texto | cupom informado no carrinho |
| `coupon.code` | texto | código do cupom |
| `coupon.applied` | booleano | cupom aplicado |
| `order.total` | dinheiro | total do pedido |
| `order.items` | número | quantidade de itens no pedido |
| `customer.group` | texto | grupo do cliente |
| `customer.loggedIn` | booleano | cliente logado |
| `product.category` | texto | categoria do produto |
| `product.price` | dinheiro | preço do produto |
| `product.stock` | número | estoque do produto |
| `shipping.cep` | texto | CEP de destino |
| `shipping.weight` | número | peso do envio |
| `checkout.method` | texto | método escolhido no checkout |
| `payment.method` | texto | meio de pagamento |

### 8.2 Operadores por tipo e composição

| Tipo do campo | Operadores | Valor comparado |
|---|---|---|
| dinheiro | `==` `!=` `>=` `<=` `>` `<` | número sem `%` |
| número | `==` `!=` `>=` `<=` `>` `<` | número sem `%` |
| texto | somente `==` e `!=` | texto entre aspas (identificador solto é erro) |
| booleano | comparação com `true`/`false`, ou o campo sozinho | `true` ou `false` |

Composição com `and`, `or`, `not` e parênteses. Precedência, da mais fraca
para a mais forte: `or`, depois `and`, depois `not`, depois a comparação ou
o campo. `and`/`or` associam à esquerda. Campo booleano pode aparecer
sozinho como condição (`when coupon.applied`, `when not customer.loggedIn`);
campo de outro tipo sozinho é erro pedindo comparação. Exemplo real, com a
precedência em ação (`and` liga mais forte que `or`):

```rhe
rule vip {
  kind discount
  when customer.group == "vip" and cart.subtotal >= 100 or not coupon.applied
  then discount 15%
}
```

Limite conhecido da forma canônica: parênteses não são preservados no texto
da expressão guardado na IR. Uma condição escrita com parênteses para mudar
o agrupamento compila para o texto sem parênteses, e é esse texto que o
descompilador emite de volta. A partir da primeira compilação o texto é
estável, mas o agrupamento original entre parênteses se perde — prefira
escrever condições cuja leitura pela precedência padrão já seja a pretendida,
ou use `condition-type` com descrição quando o agrupamento for essencial.

### 8.3 Como a condição compila para a IR

| Forma no `.rhe` | `condition` gerada na IR |
|---|---|
| `when cart.subtotal >= 299.00` (comparação única, exatamente esta) | `{ type: "subtotal_gte", value: 299, description: "Subtotal maior ou igual a R$ 299" }` |
| qualquer outra expressão `when ...` | `{ type: "expression", value: "<texto canônico da expressão>", description: "Condição: <texto>" }` |
| `condition-type` (+ `condition-value`) | `{ type: <nome>, value: <valor, se houver>, description: <nome humanizado ou condition> }` |

O caso especial `subtotal_gte` existe porque “frete/desconto a partir de um
subtotal” é a condição que os leitores detectam e os geradores sabem mapear
diretamente. Note que ele só dispara para a comparação única
`cart.subtotal >= número`: combinada com qualquer outra coisa
(`and customer.loggedIn`, por exemplo), a condição inteira vira
`expression`. O texto canônico da expressão normaliza espaços e escreve
textos entre aspas e números sem zeros decorativos (`299.00` vira `299`).

A linguagem **não avalia** a condição: ela a valida (campos, tipos,
operadores) e a guarda como intenção tipada na IR. Quem executa a regra é a
plataforma de destino, a partir do mapeamento que o gerador fizer.

### 8.4 Condição e efeito nomeados; descrição sobrescrita

Condição ou efeito que a linguagem não expressa como comparação/efeito
conhecido usa a forma nomeada: um tipo livre (`condition-type` /
`effect-type`), um valor opcional número ou texto (`condition-value` /
`effect-value`) e a descrição humana ao lado. É assim que regras detectadas
pelos leitores — tabela de frete por CEP e peso, por exemplo — sobrevivem à
ida e volta sem virar chute:

```rhe
rule tabela_frete {
  kind shipping
  title "Frete pela tabela própria"
  condition-type cep_and_weight
  condition "CEP de destino e peso do pedido"
  effect-type shipping_price
  effect "Valor pela tabela da loja"
  confidence 0.7
  evidence "app/Services/FreteService.php:14" "Método calcular(cep, peso)"
}
```

O tipo nomeado é texto livre: o compilador não valida contra uma lista de
tipos de destino. `condition "..."` e `effect "..."` também sobrescrevem a
descrição gerada de um `when`/`then` comum — úteis para manter a descrição
original detectada pelo leitor. Sem descrição declarada, a descrição padrão
da forma nomeada é o tipo humanizado (`cep_and_weight` vira
`Cep and weight`).

### 8.5 Efeitos `then`

Cinco efeitos conhecidos. O `=` é decorativo e opcional.

| Sintaxe | `effect` gerado na IR | Descrição padrão |
|---|---|---|
| `then shipping = 0` | `{ type: "free_shipping", value: 0 }` | `Frete zerado` |
| `then shipping = 19.90` | `{ type: "shipping_price", value: 19.9 }` | `Frete de R$ 19.9` |
| `then discount 10%` | `{ type: "discount_percent", value: 10 }` | `10% de desconto sobre o subtotal` |
| `then discount percent 10` | `{ type: "discount_percent", value: 10 }` | `10% de desconto sobre o subtotal` |
| `then discount amount 50.00` | `{ type: "discount_amount", value: 50 }` | `R$ 50 de desconto` |
| `then cashback 5%` | `{ type: "cashback_percent", value: 5 }` | `5% do total volta como crédito/pontos` |
| `then points 1 per 10.00` | `{ type: "points_per_amount", value: 10 }` | `1 ponto(s) por R$ 10 (arredonda para baixo)` |
| `then payment [pix, boleto, cartao]` | `{ type: "payment_methods", value: "pix,boleto,cartao" }` | `Aceita pix, boleto, cartao via gateway` |

Detalhes por efeito:

- `shipping`: exige o valor numérico do frete. Zero vira `free_shipping`;
  qualquer outro valor vira `shipping_price`. Não há trava contra valor
  negativo.
- `discount`: exige percentual (`10%` ou `percent 10`) ou valor fixo
  (`amount 50.00`). `then discount 10` sem `%` nem palavra é erro, com as
  três formas válidas na mensagem.
- `cashback`: exige percentual com `%`; número sem `%` é erro.
- `points N per valor`: N pontos a cada `valor` em dinheiro. O `value`
  guardado na IR é `valor / N` (reais por ponto) — por isso o descompilador
  emite sempre a forma `then points 1 per <value>`. N e valor precisam ser
  positivos.
- `payment`: aceita lista de meios ou meios soltos na linha
  (`then payment pix boleto`), como identificadores ou textos. A IR guarda
  os meios unidos por vírgula em um único texto. Sem nenhum meio é erro.
- Efeito fora dos cinco é erro listando os válidos e sugerindo
  `effect-type` para efeito customizado.

## 9. Padrões e inferências

### 9.1 Padrões gerais

Além dos padrões por atributo nas tabelas da seção 7:

- `confidence` ausente vale `1`; `evidence` ausente aponta para a linha da
  declaração no próprio `.rhe` (seção 6.2).
- `kind` de regra ausente vale `other`; `category` de integração ausente
  vale `other`; `area` de rota ausente vale `storefront`; `kind` de `code`
  ausente vale `service`.
- Título/nome ausente é humanizado a partir do nome do bloco: `_` e `-`
  viram espaço e a primeira letra sobe (`frete_gratis` → `Frete gratis`;
  acentos não são inventados).
- `vtex` ausente vale
  `A definir na migração (revisar destino na plataforma)`.
- Sem `source`, a IR ganha `source` padrão: projeto = nome da loja em slug
  (ou `loja`), listas vazias, contagens zero, `readersUsed: ["rhe"]`.
  `generatedAt` é o instante da compilação, salvo `generated-at` declarado.
- Sem `tokens`, tokens vazios com evidência explicando a ausência. Sem
  `idmap`, mapa vazio com a nota padrão. Sem `seo`, SEO derivado das páginas
  com URL (seção 7.11).

### 9.2 Tipo e classificação de página inferidos

Sem `type` declarado, o tipo da página é inferido nesta ordem:

1. URL `/` ou nome `home` → `home`;
2. nome contendo `checkout` → `checkout`;
3. nome contendo `admin` → `admin`;
4. nome contendo `conta` ou `account` → `account`;
5. nome contendo `busca` ou `search` → `search`;
6. nome contendo `produto` ou `product`, com URL contendo `{` ou `:` → `pdp`;
7. nome contendo `produtos`, `catalogo`, `colecao` ou `categoria` → `plp`;
8. qualquer outro caso → `content`.

Sem `class` declarado, página `checkout` ou `admin` nasce `discard` (a
plataforma de destino já tem os dela) e as demais nascem
`generated-section`. Seção sem classificação nasce `generated-section`.

### 9.3 IDs gerados

Sem `id` declarado, o id é gerado do nome do bloco em slug (minúsculas, `_`
virando `-`; outros caracteres são mantidos como escritos):

| Bloco | ID gerado |
|---|---|
| `rule frete_gratis` | `rule:frete-gratis` |
| `page home` | `page:home` |
| `section hero` dentro de `page:home` | `section:home:hero` |
| `integration mercado_pago` | `integration:mercado-pago` |
| `question relatorio_custom` | `q:relatorio-custom` |
| `route GET "/produtos"` | `route:get:-produtos` |
| `model Produto` | `model:produto` |
| `table produtos` | `table:produtos` |
| `code FreteService` | `code:freteservice` |

A rota merece atenção: o slug da URI troca `/` por `-` antes de gerar o id,
então `/produtos` produz `route:get:-produtos`, com hífen inicial. É o
comportamento atual do código; declare `id` explícito se quiser outro.

## 10. Enums: listas exatas

Estes são os valores aceitos, exatamente como estão no código. Valor fora da
lista é erro com os válidos na mensagem.

| Onde | Atributo | Valores |
|---|---|---|
| página e seção | `class` | `native`, `generated-section`, `custom-component`, `content`, `discard` |
| página | `type` | `home`, `plp`, `pdp`, `content`, `search`, `checkout`, `admin`, `account`, `other` |
| regra | `kind` | `discount`, `coupon`, `shipping`, `pricing`, `payment`, `tax`, `stock`, `loyalty`, `subscription`, `b2b`, `other` |
| integração | `category` | `payment`, `shipping`, `erp`, `email`, `analytics`, `search`, `storage`, `messaging`, `other` |
| interação | nome do bloco | `form`, `filter`, `search`, `add-to-cart`, `variation`, `shipping-calculator`, `newsletter`, `navigation`, `other` |
| rota | `area` | `storefront`, `admin`, `api`, `checkout`, `account`, `unknown` |
| código | `kind` | `controller`, `service` |

Leitura das classificações de página/seção: `native` = a plataforma de
destino já tem, é configurar; `generated-section` = seção a gerar no tema;
`custom-component` = componente customizado a construir; `content` = conteúdo
que vai para o CMS; `discard` = morre na migração (checkout/admin próprios,
por exemplo).

Não são enums: o `kind` semântico de seção (texto livre), o método de rota,
o tipo de coluna, o tipo de relacionamento, `condition-type` e
`effect-type` (nomes livres, seção 8.4).


## 11. Catálogo de erros

Todo erro de compilação é um `RheError` em pt-BR com linha, coluna e o trecho
da linha apontado com `^`. Na CLI, a mensagem sai no erro padrão prefixada
pelo caminho do arquivo, e o exit code é diferente de zero — serve para CI.
Exemplo real de saída do `check`:

```text
ruim.rhe: Campo desconhecido na condição: "carrinho.total". Campos válidos: cart.subtotal, cart.total, cart.items, cart.coupon, coupon.code, coupon.applied, order.total, order.items, customer.group, customer.loggedIn, product.category, product.price, product.stock, shipping.cep, shipping.weight, checkout.method, payment.method (linha 3, coluna 8)
  when carrinho.total >= 10
       ^
```

A compilação para no **primeiro** erro encontrado; corrija e rode de novo.
Os grupos abaixo cobrem as mensagens que o parser e o compilador produzem.

### 11.1 Sintaxe (lexer e parser)

| Mensagem (padrão) | Causa | Correção |
|---|---|---|
| `Arquivo .rhe deve começar com o cabeçalho de versão, ex.: "rhe 1"` | primeira palavra não é `rhe` | começar o arquivo com `rhe 1` |
| `Cabeçalho deve ser "rhe 1" (versão inteira da linguagem)` | versão ausente ou não inteira | escrever `rhe 1` |
| `Texto sem aspas de fechamento` | texto aberto e não fechado na linha | fechar as aspas na mesma linha |
| `Escape inválido "\x" em texto` | escape fora dos quatro válidos | usar `\"`, `\\`, `\n` ou `\t` |
| `Caractere inesperado "x"` | caractere fora do alfabeto da linguagem (ex.: `@`, `;`, `:` solto) | remover ou colocar dentro de texto entre aspas |
| `Esperado nome de bloco ou atributo, encontrado "..."` | linha começando com número, símbolo ou `}` a mais | começar a instrução com uma palavra |
| `Esperado "{" para abrir o bloco, encontrado "..."` / `Bloco sem "}" de fechamento` | chaves desbalanceadas | conferir abertura e fechamento dos blocos |
| `Lista sem "]" de fechamento` | colchete não fechado | fechar a lista |
| `Valor inesperado "..."` | símbolo onde se esperava valor (ex.: `->` fora de redirect) | revisar a linha |
| `Redirect deve ser: redirect "/origem" -> "/destino" 301` e variantes | redirect fora da forma especial | seguir a forma da seção 7.10 |
| `Condição deve começar com um campo, ex.: cart.subtotal >= 299.00` | `when` começando com número/texto | começar pelo campo (seção 8.1) |
| `Esperado ")" para fechar a condição entre parênteses` | parêntese não fechado no `when` | fechar o parêntese |

### 11.2 Bloco ou atributo desconhecido ou repetido

| Mensagem (padrão) | Causa | Correção |
|---|---|---|
| `Bloco desconhecido: "x". Blocos válidos: ...` | palavra de topo fora da lista da seção 5 | usar um bloco válido (confira grafia com hífen) |
| `Atributo "x" não existe em <bloco>. Válidos: ...` | atributo que o bloco não aceita | usar um dos listados; a mensagem traz a lista |
| `Atributo "x" repetido em <bloco>` | atributo de valor único declarado duas vezes | deixar uma declaração só (os repetíveis estão marcados na seção 7) |
| `Bloco store duplicado` / `tokens` / `idmap` / `data` duplicado | bloco único declarado duas vezes | fundir em um bloco só |
| `Bloco <x> precisa de nome, ex.: <x> meu_nome { ... }` | bloco nomeado sem nome (ou sem `{` após o nome) | dar nome ao bloco |
| `Bloco store precisa do nome: store "Minha Loja" { ... }` | `store` sem rótulo entre aspas | declarar o nome entre aspas |
| `Bloco seo precisa da URL: seo "/caminho" { ... }` | `seo` sem URL | declarar a URL entre aspas |
| `Rota deve ser: route GET "/caminho" { ... }` | rota sem método ou sem URI | seguir a forma da seção 7.12 |
| `Coluna em tabela <x> deve ser: column nome tipo { ... }` | coluna sem nome reconhecido (falta o bloco) | `column nome tipo { ... }` |
| `Método em código <x> deve ser: method nome { ... }` | método sem nome/bloco | `method nome { ... }` |
| `Registro <x> precisa do id, ex.: <x> "1" { ... }` | registro de `data` sem rótulo de id | declarar o id entre aspas |

### 11.3 Tipos de atributo

| Mensagem (padrão) | Causa | Correção |
|---|---|---|
| `"<attr>" em <bloco> espera exatamente um valor, recebeu N` | atributo com zero ou vários valores na linha | um valor por atributo (lista usa `[ ... ]`) |
| `"<attr>" em <bloco> é atributo, não bloco` | atributo comum com `{ ... }` | tirar o bloco ou usar o atributo certo |
| `"<attr>" em <bloco> espera texto, recebeu ...` | número/booleano/lista onde vai texto | texto entre aspas ou identificador |
| `"<attr>" em <bloco> espera número, recebeu ...` | texto ou número com `%` onde vai número | número puro, sem `%` |
| `"<attr>" em <bloco> espera true ou false, recebeu ...` | outro valor onde vai booleano | `true` ou `false` |
| `"<attr>" em <bloco> espera lista [...], recebeu ...` | valor solto onde vai lista | envolver em `[ ... ]` |
| `"<attr>" em <bloco> espera lista de textos, recebeu ...` | item numérico/booleano dentro da lista | itens como texto ou identificador |
| `Token <grupo> deve ser: <grupo> nome "valor"` | entrada de token fora da forma | `color nome "valor"` |
| `breakpoint espera número de pixels, ex.: breakpoint 768` | breakpoint não numérico | número de pixels |
| `cast em model <x> deve ser: cast campo tipo` | cast fora da forma | `cast campo tipo` |
| `relationship em model <x> deve ser: relationship metodo tipo Alvo` | relacionamento fora da forma | três identificadores |
| `columns do mapping deve ser: campo coluna_de_origem` | linha de `columns` sem coluna de origem | `campo coluna` por linha |
| `warning em source/data espera texto entre aspas` | warning como identificador | texto entre aspas |
| `target-id do idmap deve ser texto ou null` | outro tipo em `target-id` | texto entre aspas ou `null` |
| `entry do idmap precisa de <campo>` | entry sem campo obrigatório | declarar os campos da seção 7.14 |
| `Pergunta <x> precisa de ask "..."` | `question` sem `ask` | declarar a pergunta |

### 11.4 Enum inválido

| Mensagem (padrão) | Causa | Correção |
|---|---|---|
| `"<attr>" inválido em <bloco>: "x". Válidos: ...` | valor fora do enum (`class`, `type`, `kind`, `category`, `area`) | usar um dos valores da seção 10 |
| `Tipo de interação inválido: "x". Válidos: ...` | nome do bloco `interaction` fora do enum | usar um tipo da seção 10 |
| `Seção <x> tem kind "..." e class "..." conflitantes` | `kind` com valor de classificação diferente do `class` | deixar só um dos dois, ou igualar |

### 11.5 Evidência e confiança

| Mensagem (padrão) | Causa | Correção |
|---|---|---|
| `evidence em <bloco> deve ser: evidence "arquivo:linha" "detalhe"` | evidência sem texto de referência | `evidence "arquivo:linha" "detalhe"` |
| `evidence em <bloco> deve ter formato "arquivo:linha", recebido "..."` | referência sem `:linha` numérica no fim | acrescentar `:linha` |
| `Detalhe da evidence em <bloco> deve ser texto entre aspas` | detalhe como identificador/número | detalhe entre aspas, ou omitir |
| `confidence em <bloco> deve estar entre 0 e 1, recebido N` | confiança fora do intervalo | valor entre 0 e 1 |

### 11.6 Condição e efeito

| Mensagem (padrão) | Causa | Correção |
|---|---|---|
| `Campo desconhecido na condição: "x". Campos válidos: ...` | campo fora dos 17 | usar um campo da seção 8.1 |
| `Campo "x" é <tipo> e precisa de comparação, ex.: x >= 100` | campo não booleano sozinho no `when` | comparar com um valor |
| `Campo "x" (valor em dinheiro/número) deve ser comparado com número, recebeu ...` | dinheiro/número comparado com texto ou `%` | número puro |
| `Campo de texto "x" só aceita == ou !=, não ">"` | operador de ordem em texto | usar `==` ou `!=` |
| `Campo "x" deve ser comparado com texto entre aspas, recebeu ...` | texto comparado com identificador/número | texto entre aspas |
| `Campo "x" deve ser comparado com true ou false, recebeu ...` | booleano comparado com outro tipo | `true`/`false` ou campo sozinho |
| `Regra <x> tem when e condition-type ao mesmo tempo; use um dos dois` | duas formas de condição | deixar uma |
| `Regra <x> tem then e effect-type ao mesmo tempo; use um dos dois` | duas formas de efeito | deixar uma |
| `condition-value/effect-value em <regra> espera número ou texto` | valor nomeado de outro tipo | número ou texto |
| `then em <regra> deve ser um efeito, ex.: ...` | `then` vazio ou começando com não-identificador | um dos efeitos da seção 8.5 |
| `Efeito desconhecido em <regra>: "then x". Válidos: shipping, discount, cashback, points, payment ...` | efeito fora dos cinco | efeito conhecido ou `effect-type` |
| `then discount em <regra> deve ser "then discount 10%", "then discount percent 10" ou "then discount amount 50.00"` | desconto sem forma válida | uma das três formas |
| `then cashback em <regra> espera percentual, ex.: then cashback 5%` | cashback sem `%` | acrescentar `%` |
| `then points em <regra> deve ser: then points 1 per 10.00` | falta o `per` ou os valores | forma completa |
| `then points em <regra> precisa de valores positivos` | pontos ou valor zero/negativo | valores positivos |
| `then payment em <regra> espera os meios, ex.: then payment [pix, boleto, cartao]` | nenhum meio declarado | listar os meios |
| `then shipping em <regra> espera o valor do frete...` (e variantes de `discount`/`cashback`/`points`) | falta o número do efeito | declarar o valor |

### 11.7 Duplicados

| Mensagem (padrão) | Causa | Correção |
|---|---|---|
| `rule duplicado: "rule:x" já foi declarado neste arquivo` (e o mesmo para `page`, `integration`, `question`, `model`, `table`, `code`) | dois blocos com o mesmo id gerado ou declarado | renomear um deles ou declarar `id` distintos |
| `rota de página duplicado: "/x" já foi declarado neste arquivo` | duas páginas com a mesma URL | uma página por URL |
| `redirect duplicado: "/a" já foi declarado neste arquivo` | dois redirects com a mesma origem | um redirect por origem |
| `route duplicado: "GET /x" já foi declarado neste arquivo` | mesma rota (método + URI) duas vezes | remover a repetida |
| `Seção duplicada na página <x>: <seção>` | duas seções com o mesmo id na página | renomear ou declarar `id` distintos |

### 11.8 IR final inválida

Passada a checagem semântica, o compilador valida a IR gerada com
`validateStoreIrV1`. Se houver erro de contrato, a compilação falha com a
lista completa, apontando para a linha 1 do arquivo:

```text
A loja declarada gera uma Store IR inválida:
- <erro 1>
- <erro 2>
(linha 1, coluna 1)
```

Entram aqui, por exemplo: moeda/locale da loja fora do formato, redirect com
caminho relativo/status inválido/para si mesmo, regra com confiança abaixo
de 0,6 sem pergunta correspondente, SKU apontando para produto inexistente,
evidência apontando para `.env`, id de seção repetido entre páginas
diferentes. A lista completa das regras de validação está em
[Store IR](store-ir.md). Avisos de validação (confiança baixa de seção, rota
repetida na origem, model sem tabela detectada…) não bloqueiam a compilação
e não são impressos pela CLI hoje; eles existem no retorno de
`validateStoreIrV1` para quem usa a API.

## 12. Descompilador e forma canônica

### 12.1 O que o descompilador emite

`decompileToRhe` transforma uma Store IR v1 em `.rhe` canônico e estável:
cabeçalho com comentários de orientação, `rhe 1`, indentação de dois espaços,
um atributo por linha e ordem fixa de blocos — `store`, `source`, regras,
páginas (com seções aninhadas), `tokens`, interações globais, `seo`,
integrações, perguntas, redirects, rotas, models, tabelas, código, `idmap` e
`data`. Dentro de cada bloco, `id`, `confidence` e `evidence` são emitidos
explicitamente, listas vazias e campos opcionais ausentes são omitidos, e
condições/efeitos voltam para a forma `when`/`then` quando o tipo é um dos
conhecidos (`subtotal_gte` vira `when cart.subtotal >= N`; `expression` volta
como o texto guardado; os demais tipos voltam como `condition-type`/
`effect-type` com valor e descrição).

Nomes de bloco são saneados para caber na sintaxe (caracteres fora de
letra/dígito/`_` viram `_`), mas o `id` explícito e, quando preciso, o
atributo `name` preservam os valores originais. Bloco `tokens` só é emitido
se houver token ou evidência; `idmap` só é emitido se houver entradas (a nota
de um mapa vazio não sobrevive à ida e volta: ao recompilar, vale a nota
padrão); interações que estavam dentro de uma página voltam como
interações globais, que é onde a IR as guarda.

### 12.2 Ida e volta idêntica, provada por teste

A garantia é: descompilar, compilar e descompilar de novo produz o mesmo
texto, e a IR recompilada é idêntica à original — inclusive dados, backend,
mapa de IDs, evidências e `generatedAt`. Isso é provado por teste
(`tests/rhe-language.test.ts`) sobre três casos: o exemplo
`examples/mini-loja.rhe` compilado, a IR analisada da loja de exemplo com
dump de banco (ida e volta com dados) e uma regra com condição composta
`and`/`or`/`not`. O mesmo arquivo de testes cobre os erros de sintaxe/tipos
com linha:coluna, o redirect declarado vencendo a heurística do gerador e os
exit codes da CLI.

### 12.3 `loja.rhe` da análise × `decompile` com dados

São dois artefatos diferentes, com intenções diferentes:

| Artefato | Dados do banco | Uso |
|---|---|---|
| `loja.rhe` emitido pela análise FastStore | **omitidos** (catálogo, clientes e pedidos ficam só na IR JSON), com comentário no arquivo explicando a omissão | especificação legível para revisão humana e versionamento |
| saída do comando `decompile` | **incluídos**, quando a IR tem `data` | ida e volta completa; arquivo sensível (seção 13) |

O `loja.rhe` da análise compila de volta para uma IR sem `data`, com as
mesmas regras e páginas — também provado por teste, incluindo a ausência de
e-mail de cliente no artefato. Na API, a escolha é a opção `includeData` de
`decompileToRhe` (padrão `true`; a análise usa `false`).

## 13. Bloco `data`, dados sensíveis e PII

Arquivo `.rhe` com bloco `data` contém dados reais de clientes e pedidos
(nome, e-mail, documento, telefone, histórico de compras). Trate-o como
arquivo sensível, igual à IR JSON com dados: **não commitar**, não anexar em
lugar público, compartilhar só com quem precisa migrar a loja. O comando
`decompile` avisa quando o arquivo gerado inclui dados; o `loja.rhe` da
análise já nasce sem eles e é a versão segura para versionar.

O que nunca entra, nem no `data`: senha, hash, token ou segredo. Na leitura
do dump, colunas sensíveis são descartadas antes de virar IR, e o bloco
registra em `dropped` quais foram (só `tabela.coluna`, sem valores). Se uma
chave sensível aparecer dentro de `data` mesmo assim, a validação final da IR
recusa a compilação. E-mail e documento de cliente existem porque a
importação precisa deles; relatórios e logs devem mascarar. Detalhes em
[Segurança e privacidade](seguranca-e-privacidade.md).

## 14. Editor, Git e versionamento

- **VS Code**: em [`editors/vscode/`](../editors/vscode/) há uma extensão
  mínima (gramática TextMate em `syntaxes/rhe.tmLanguage.json` +
  `language-configuration.json`) que registra a linguagem `rhe` para
  arquivos `.rhe`, com highlight de sintaxe. Não está publicada em
  marketplace: instale a pasta como extensão local ou copie a gramática para
  o seu editor. É só highlight — não há autocomplete, diagnósticos nem
  language server.
- **Git/GitHub**: o `.gitattributes` do repositório marca
  `*.rhe linguist-language=Store-IR` (e `text eol=lf`), para o GitHub tratar
  `.rhe` como linguagem própria nas estatísticas e diffs.
- **Versionamento da linguagem**: o cabeçalho declara a versão (`rhe 1`).
  Versão inteira diferente de 1 é erro explícito —
  `Versão da linguagem .rhe não suportada: rhe 2 (esta versão do motor lê rhe 1)` —
  nunca interpretação silenciosa com regras de outra versão. A versão da
  linguagem acompanha a da IR que ela compila (`store-ir/v1`).

## 15. Exemplo completo

Exemplo cobrindo todos os blocos de topo, compilado e validado com
`check` (exit 0). Para um exemplo comentado e mais próximo de uma loja real,
veja [`examples/mini-loja.rhe`](../examples/mini-loja.rhe).

```rhe
rhe 1

store "Loja Exemplo" {
  currency BRL
  locale pt-BR
}

source {
  project "loja-exemplo"
  languages [PHP, TypeScript]
  frameworks [Laravel]
  files-scanned 120
  files-skipped 8
  readers [laravel-ts, blade-css-ts]
}

rule frete_gratis {
  kind shipping
  title "Frete grátis a partir de R$ 299"
  when cart.subtotal >= 299.00 and customer.loggedIn
  then shipping = 0
  vtex "Logística VTEX + promoção de frete grátis"
  confidence 0.9
  evidence "app/Services/FreteService.php:10" "Retorna frete 0 a partir de R$ 299"
}

rule tabela_frete {
  kind shipping
  title "Frete pela tabela própria"
  condition-type cep_and_weight
  condition "CEP de destino e peso do pedido"
  effect-type shipping_price
  effect "Valor pela tabela da loja"
  confidence 0.7
  evidence "app/Services/FreteService.php:14" "Método calcular(cep, peso)"
}

page home "/" {
  type home
  view "home"
  title "Loja Exemplo"
  meta "Ofertas da semana"
  h1 "Ofertas"
  class generated-section
  analytics [view_item_list]

  section hero {
    kind hero
    class generated-section
    headings ["Ofertas"]
    texts ["Frete grátis acima de R$ 299"]
    rationale "Hero próprio da loja."
  }

  section newsletter {
    kind newsletter
    class content
    interaction newsletter {
      description "Assinatura de newsletter"
      action "/newsletter"
      method POST
      fields [email]
    }
  }
}

interaction search {
  description "Busca de produtos"
  action "/busca"
  method GET
  fields [q]
}

tokens {
  color cor-primaria "#14532d"
  font fonte-principal "\"Inter\", Arial, sans-serif"
  radius raio-borda "12px"
  spacing espacamento-secao "48px"
  breakpoint 768
  css "--cor-primaria" "#14532d"
  evidence "resources/css/app.css:2" "Variável --cor-primaria"
}

integration mercado_pago {
  name "Mercado Pago"
  category payment
  config [mercadopago]
  confidence 0.85
  evidence "config/services.php:5" "Chave mercadopago (valor não lido)"
}

question relatorio_custom {
  topic "code:relatoriocustomservice"
  ask "O que o RelatorioCustomService faz e qual o destino dele?"
  reason "Lógica sem sinal legível por heurística."
  confidence 0.4
  evidence "app/Services/RelatorioCustomService.php:4" "Service Laravel"
}

redirect "/loja" -> "/" 301 {
  note "URL legada."
}

seo "/" {
  title "Loja Exemplo"
  meta "Ofertas da semana"
  page "page:home"
}

route GET "/produtos" {
  route-name "produtos.index"
  controller "ProdutoController"
  action "index"
  area storefront
  confidence 0.95
  evidence "routes/web.php:12" "Route::get('/produtos')"
}

model Produto {
  table "produtos"
  inferred false
  fillable [nome, preco, estoque]
  cast preco decimal
  relationship categoria belongsTo Categoria
  confidence 0.95
  evidence "app/Models/Produto.php:8" "Model Produto"
}

table produtos {
  column id bigint {
    unique true
    evidence "database/migrations/cria_produtos.php:14" "id"
  }
  column nome string {
    nullable false
    evidence "database/migrations/cria_produtos.php:15" "nome"
  }
  confidence 0.95
  evidence "database/migrations/cria_produtos.php:13" "Schema::create produtos"
}

code FreteService {
  kind service
  method calcular {
    visibility public
    params "cep, peso"
    returns "float"
    signals [frete, cep]
    evidence "app/Services/FreteService.php:14" "function calcular"
  }
  confidence 0.9
  evidence "app/Services/FreteService.php:5" "class FreteService"
}

idmap {
  note "Mapa origem-destino da migração."
  entry {
    source-kind "model"
    source-id "Produto"
    target-kind "vtex:product+sku"
    target-id null
    strategy "idempotente pelo id de origem"
  }
}

data {
  source-file "dump.sql"
  tables 7
  rows 25
  dropped [clientes.senha_hash]
  warning "Exemplo fictício para documentação."
  mapping {
    entity "products"
    table "produtos"
    columns {
      id id
      name nome
      price preco
    }
    confidence 0.9
    evidence "dump.sql:40" "Tabela produtos mapeada"
  }
  category "1" {
    name "Camisetas"
    slug "camisetas"
    confidence 0.9
    evidence "dump.sql:50" "INSERT categorias"
  }
  product "1" {
    name "Camiseta Básica"
    slug "camiseta-basica"
    category "1"
    price 59.90
    stock 10
    confidence 0.9
    evidence "dump.sql:60" "INSERT produtos"
  }
  sku "1" {
    product "1"
    name "Camiseta Básica P"
    ref "CAM-P"
    price 59.90
    stock 4
    synthesized false
    confidence 0.9
    evidence "dump.sql:70" "INSERT variacoes"
  }
  customer "1" {
    name "Cliente Exemplo"
    email "cliente@exemplo.com.br"
    confidence 0.9
    evidence "dump.sql:80" "INSERT clientes"
  }
  coupon "1" {
    code "BEMVINDO10"
    percent 10
    confidence 0.9
    evidence "dump.sql:90" "INSERT cupons"
  }
  order "1" {
    customer "1"
    status "pago"
    total 59.90
    discount 0
    shipping 0
    created-at "2026-12-01T10:00:00Z"
    item "1" {
      product "1"
      sku "1"
      name "Camiseta Básica P"
      quantity 1
      unit-price 59.90
    }
    confidence 0.9
    evidence "dump.sql:100" "INSERT pedidos"
  }
}
```

## 16. Limites honestos

- **Declarativa v1**: condições cobrem regras de loja sobre 17 campos
  conhecidos; não há loops, funções, variáveis, imports nem aritmética, por
  desenho. Lógica que não cabe vira `condition-type`/`effect-type` nomeado
  com descrição, ou `question` — nunca aproximação silenciosa.
- **A condição não é executada** pela linguagem: ela é validada e guardada
  como intenção na IR. Parênteses de agrupamento não sobrevivem ao texto
  canônico da expressão (seção 8.2).
- **Tipos nomeados são texto livre**: `condition-type`, `effect-type`, método
  de rota, tipo de coluna e tipo de relacionamento não são validados contra
  listas do destino. A conferência de que o destino entende aquele tipo é do
  gerador e da revisão humana.
- **Blocos de inventário** (`route`, `model`, `table`, `code`, `idmap`,
  `data`) nascem normalmente do descompilador a partir dos leitores. Escrever
  à mão é possível e válido, mas o uso esperado da edição humana é revisar a
  especificação: regras, páginas, tokens, redirects, perguntas.
- **Checagens que não existem hoje**: `source` repetido (o último vence),
  `seo` duplicado ou apontando para página inexistente, interação global
  duplicada, valor negativo em `then shipping`, `condition-value`/
  `effect-value` sem o tipo correspondente (ignorado). A validação final da
  IR pega os contratos estruturais; o resto é revisão.
- **Erro para no primeiro**: a compilação reporta um erro por vez, com
  linha:coluna. Não há modo de listar todos os erros de uma vez.
- **`.rhe` com `data` é sensível** (seção 13). O artefato seguro para
  versionar é o `loja.rhe` da análise, sem dados.
- **Editor é só highlight**: sem diagnósticos no editor; a validação é o
  comando `check`.

Veja também: [Store IR](store-ir.md) ·
[Arquitetura](arquitetura.md) · [Leitores](leitores.md) ·
[Geradores e importador](geradores-e-importador.md) ·
[CLI e API](cli-e-api.md) · [Guia de migração](guia-de-migracao.md) ·
[Perguntas frequentes](perguntas-frequentes.md)
