# Linguagem `.rhe` — a Store IR legível e editável

A Store IR é o modelo único no meio da Sto**rhe**. Em JSON ela é ótima para
máquina e ruim para humano revisar. A linguagem **`.rhe`** é a mesma Store
IR em sintaxe declarativa própria — tipo Terraform ou schema do Prisma —
feita para ser lida, editada e versionada no Git.

É declarativa por desenho: **sem loops, sem funções, sem lógica arbitrária**.
Uma loja se descreve; quem executa é o motor. Isso mantém tudo analisável
estaticamente, que é o que permite provar paridade antes da virada.

```text
loja.rhe ──compile──▶ Store IR JSON ──geradores──▶ FastStore / Shopify / VTEX
loja.rhe ◀─decompile─ Store IR JSON ◀──leitores── Laravel / React / Vue / Angular
```

## Comandos

```bash
# Validar sem gerar nada (exit code != 0 em erro, com linha:coluna)
npm run cli -- check examples/mini-loja.rhe

# Compilar .rhe -> Store IR JSON
npm run cli -- compile examples/mini-loja.rhe --out store-ir.json

# Descompilar IR JSON -> .rhe canônico
npm run cli -- decompile demo-output-faststore/store-ir-v1.json --out loja.rhe
```

A análise FastStore também emite `loja.rhe` junto dos artefatos: a
especificação da loja analisada, **sem dados de clientes/pedidos**, pronta
para revisão humana. Editou uma regra? Recompile e gere de novo a partir da
IR compilada.

O descompilador com dados (comando `decompile`) inclui catálogo, clientes e
pedidos para a ida e volta ser completa — trate esse arquivo como sensível,
igual ao JSON da IR com dados.

## Anatomia de um arquivo

Todo arquivo começa com o cabeçalho de versão. Comentários começam com `#`.
Atributos ocupam uma linha; blocos usam `{ }`; listas usam `[a, b, c]`;
textos usam aspas duplas com escapes `\"`, `\\`, `\n`, `\t`.

```rhe
rhe 1

store "Mini Loja" {
  currency BRL
  locale pt-BR
}

rule frete_gratis {
  kind shipping
  title "Frete grátis em compras a partir de R$ 299"
  when cart.subtotal >= 299.00
  then shipping = 0
  confidence 0.9
  evidence "app/Services/FreteService.php:10" "Retorna frete 0 a partir de R$ 299"
}

page home "/" {
  type home
  view "home"
  title "Mini Loja — ofertas da semana"
  class generated-section

  section hero {
    kind hero
    class generated-section
    headings ["Ofertas da semana"]
  }
}

redirect "/produto-antigo" -> "/produtos" 301
```

Exemplo completo e comentado: [`examples/mini-loja.rhe`](../examples/mini-loja.rhe).

## Blocos

| Bloco | O que declara |
|---|---|
| `store "Nome"` | identidade da loja: `currency` (ISO, ex.: `BRL`), `locale` (ex.: `pt-BR`) |
| `source` | metadados da leitura (projeto, linguagens, leitores) — emitido pelo descompilador |
| `rule nome` | regra de negócio como intenção: `kind`, `title`, `when`/`then`, `vtex`, `confidence`, `evidence` |
| `page nome "/url"` | página: `type`, `view`, `title`, `meta`, `h1`, `class`, `section` aninhadas, `interaction`, `analytics` |
| `section nome` | seção dentro de página: `kind`, `class`, `headings`, `texts`, `includes`, `reuse`, `interaction` |
| `tokens` | tokens visuais: `color`, `font`, `radius`, `spacing`, `breakpoint`, `css` |
| `integration nome` | integração: `name`, `category`, `config` (só nomes de chave, nunca valores) |
| `question nome` | pergunta para humano: `topic`, `ask`, `reason` |
| `redirect "/a" -> "/b" 301` | redirect declarado (vence a heurística do gerador); `note` opcional em bloco |
| `seo "/url"` | SEO explícito de uma página: `title`, `meta`, `page` |
| `interaction tipo` | interação global (busca, newsletter…): `description`, `action`, `method`, `fields` |
| `route GET "/caminho"` | rota do backend: `route-name`, `controller`, `action`, `area` |
| `model Nome` | model: `table`, `inferred`, `fillable`, `cast`, `relationship` |
| `table nome` | tabela com `column nome tipo { nullable, unique, default }` |
| `code Nome` | controller/service com `method nome { visibility, params, returns, view, signals }` |
| `idmap` | mapa de IDs origem→destino com `entry` por registro |
| `data` | dados reais do dump: `mapping`, `category`, `product`, `sku`, `customer`, `coupon`, `order`/`item` |

Todo bloco de entidade aceita `id "..."` (identificador exato na IR),
`confidence 0.92` (0 a 1) e `evidence "arquivo:linha" "detalhe"`
(repetível). Sem `evidence` declarada, a evidência é a própria linha do
arquivo `.rhe`; sem `confidence`, vale `1` (declarado por humano).

Classificações de página/seção (`class`): `native`, `generated-section`,
`custom-component`, `content`, `discard`. Tipos de página (`type`): `home`,
`plp`, `pdp`, `content`, `search`, `checkout`, `admin`, `account`, `other`.
Tipos de regra (`kind`): `discount`, `coupon`, `shipping`, `pricing`,
`payment`, `tax`, `stock`, `loyalty`, `subscription`, `b2b`, `other`.

## Regras: `when` e `then`

A condição é uma expressão tipada sobre campos conhecidos, com `and`, `or`,
`not` e parênteses:

| Campo | Tipo |
|---|---|
| `cart.subtotal`, `cart.total`, `order.total`, `product.price` | dinheiro |
| `cart.items`, `order.items`, `product.stock`, `shipping.weight` | número |
| `cart.coupon`, `coupon.code`, `customer.group`, `product.category`, `shipping.cep`, `checkout.method`, `payment.method` | texto (`==`/`!=`) |
| `coupon.applied`, `customer.loggedIn` | booleano |

```rhe
when customer.group == "vip" and cart.subtotal >= 100 or not coupon.applied
```

Campo desconhecido, comparar dinheiro com texto ou texto com `>` são erros
de compilação com linha e coluna — não viram regra errada em silêncio.

Efeitos (`then`):

```rhe
then shipping = 0                  # frete grátis
then shipping = 19.90              # frete fixo
then discount 10%                  # percentual
then discount amount 50.00         # valor fixo
then cashback 5%
then points 1 per 10.00            # fidelidade
then payment [pix, boleto, cartao]
```

Condição ou efeito que a linguagem não expressa como comparação/efeito
conhecido usa a forma nomeada, com descrição humana ao lado — é assim que
regras detectadas pelos leitores (tabela de frete por CEP/peso, por exemplo)
sobrevivem à ida e volta sem virar chute:

```rhe
condition-type cep_and_weight
condition "CEP de destino e peso do pedido"
effect-type shipping_price
effect "Valor de frete pela tabela/fórmula própria da loja"
```

`condition "..."` e `effect "..."` também sobrescrevem a descrição gerada
de um `when`/`then` comum.

## Erros

Erros são em português, com linha, coluna e o trecho apontado:

```text
loja.rhe: Campo desconhecido na condição: "carrinho.total". Campos válidos: cart.subtotal, ... (linha 3, coluna 8)
  when carrinho.total >= 10
       ^
```

Bloco ou atributo desconhecido, `class`/`kind`/`type` inválido, confiança
fora de 0–1, página ou redirect duplicado e IR final inválida também são
erros de compilação. `check` devolve exit code diferente de zero nesses
casos, para usar em CI.

## Ida e volta

O descompilador emite uma forma **canônica e estável**: descompilar,
compilar e descompilar de novo produz o mesmo texto, e a IR recompilada é
idêntica à original — inclusive com dados, backend, mapa de IDs e
evidências. Isso é provado por teste sobre a IR analisada da loja de
exemplo com dump.

## Editor

Em [`editors/vscode/`](../editors/vscode/) há uma extensão mínima do VS Code
(gramática TextMate + configuração de linguagem) para highlight de `.rhe`,
sem publicação em marketplace: instale a pasta como extensão local ou copie
a gramática para o seu editor. O `.gitattributes` do repositório marca
`*.rhe` como linguagem própria para o GitHub.

## Limites honestos

- Linguagem declarativa v1: condições cobrem regras de loja, não lógica
  arbitrária. Sem loops e funções por desenho, não por falta.
- A sintaxe cobre a Store IR v1 inteira, mas os blocos de inventário
  (`route`, `model`, `table`, `code`, `idmap`, `data`) nascem do
  descompilador; escrever à mão é possível, o uso esperado é revisar e
  editar a especificação (regras, páginas, tokens, redirects, perguntas).
- `.rhe` com bloco `data` contém dados de clientes/pedidos: arquivo
  sensível, não commitar. O `loja.rhe` da análise omite os dados.
