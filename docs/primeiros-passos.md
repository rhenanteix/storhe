# Primeiros passos com a Sto**rhe**

Este guia leva você do zero à primeira análise completa: instalar, rodar as
demos que acompanham o repositório, analisar a loja de exemplo, entender cada
arquivo gerado, ler o relatório de paridade e as perguntas para humano, editar
a especificação da loja na linguagem `.rhe` e recompilar. No fim, ele aponta o
caminho de leitura para cada perfil.

A Sto**rhe** é um **motor de migração de ecommerce**: ela lê uma loja sob
medida inteira — código, regras de negócio, vitrine, integrações, URLs e,
quando você informa o dump do banco, os dados reais — e gera a migração para a
plataforma de destino: modelo intermediário validado (a Store IR), vitrine
gerada, redirects, plano de importação e relatório de paridade. Ela não é um
CMS e não traduz código linha a linha; o desenho completo está em
[arquitetura.md](arquitetura.md) e as respostas curtas em
[perguntas-frequentes.md](perguntas-frequentes.md).

> **Regra que vale para tudo neste guia:** o código da loja analisada é
> **lido, nunca executado**, e arquivos `.env` nunca são lidos. Os detalhes e
> os limites dessa garantia estão em
> [seguranca-e-privacidade.md](seguranca-e-privacidade.md).

## Requisitos

| Requisito | Detalhe |
| --- | --- |
| Node.js | **20 ou superior** (`engines.node: ">=20"` no `package.json`) |
| npm | O que acompanha o Node; usado para instalar e rodar os scripts |
| PHP | **Não precisa.** Os leitores de Laravel/Blade são heurística textual determinística em TypeScript; nenhum código PHP é executado |
| Conta VTEX/Shopify | **Não precisa** para analisar, gerar artefatos e fazer dry-run. Só a importação real para a VTEX pede credenciais de ambiente |
| Git | Só para clonar o repositório e, opcionalmente, para a prova real (que clona lojas open source de terceiros) |
| Dependências de runtime | Nenhuma: o núcleo é TypeScript strict sobre Node puro. As `devDependencies` (TypeScript, tipos, React para o preview) servem para build, teste e verificação |

Confira a versão do Node antes de começar:

```bash
node --version   # precisa ser v20 ou maior
```

## Instalação

Clone o repositório, entre na pasta e instale:

```bash
git clone <url-do-repositorio>
cd storhe
npm install
```

O `npm install` baixa só as dependências de desenvolvimento. Para confirmar que
o ambiente está íntegro, rode a checagem de tipos e a suíte de testes:

```bash
npm run typecheck
npm test
```

O esperado hoje: typecheck verde e **53/53 testes** passando. O `npm test`
compila o projeto (`tsc`) e roda os testes sobre o resultado em `dist/`; é
também esse build que os outros scripts reutilizam.

Se você quiser chamar a CLI direto, sem o npm no meio, compile uma vez e use o
arquivo gerado:

```bash
npm run build
node dist/src/cli.js
```

Sem comando, a CLI imprime a ajuda e sai com código 0. A referência completa
de comandos, flags e códigos de saída está em [cli-e-api.md](cli-e-api.md).

## As demos do repositório

Quatro scripts mostram o motor funcionando sobre as lojas de exemplo
(`fixtures/`), sem tocar em nenhuma conta real. Rode nesta ordem:

### 1. `npm run demo` — a fatia completa

```bash
npm run demo
```

É a demo principal. Ela encadeia, sobre a loja Laravel de exemplo
(`fixtures/mini-loja-laravel`):

1. análise para **Shopify** (`--target shopify`) → pasta `demo-output/`;
2. análise para **VTEX** (`--target vtex`) → pasta `demo-output-vtex/`;
3. análise para **FastStore com o dump de exemplo**
   (`--target faststore --dump fixtures/mini-loja-laravel/dump.sql`) → pasta
   `demo-output-faststore/`;
4. **importação VTEX executada contra o transporte mock** (em memória, sem
   rede), gravando estado e relatório dentro de `demo-output-faststore/vtex/`;
5. **verificação de que o FastStore gerado compila** (`verify:faststore`).

Nada é chamado na rede e nenhuma credencial é pedida: o mock simula as
respostas da VTEX para provar idempotência e retomada em teste, não para
importar de verdade.

### 2. `npm run demo:frontends` — as três vitrines JS

```bash
npm run demo:frontends
```

Analisa as lojas de exemplo Next (`fixtures/mini-loja-next`), Nuxt
(`fixtures/mini-loja-nuxt`) e Angular (`fixtures/mini-loja-angular`) para
FastStore — saídas em `demo-output-next/`, `demo-output-nuxt/` e
`demo-output-angular/` — e prova que o FastStore gerado a partir das três
origens compila. É a demonstração de que Blade, React/Next, Vue/Nuxt e Angular
devolvem a mesma especificação de experiência para a Store IR; como cada leitor
trabalha está em [leitores.md](leitores.md).

### 3. `npm run demo:rhe` — a linguagem `.rhe`

```bash
npm run demo:rhe
```

Roda a análise FastStore com dump, valida o `loja.rhe` emitido
(`check`), compila esse arquivo de volta para Store IR JSON
(`demo-output-faststore/store-ir-compilada.json`) e valida o exemplo comentado
`examples/mini-loja.rhe`. É o ciclo completo da linguagem declarativa:
especificação legível → IR validada. A referência da linguagem está em
[linguagem-rhe.md](linguagem-rhe.md).

### 4. `npm run verify:faststore` — o preview compila

```bash
npm run verify:faststore
```

Roda `tsc --noEmit` sobre o FastStore gerado em `demo-output-faststore/`
(por isso ele depende de a demo ou a análise FastStore já ter rodado). Compilar
e renderizar isolado prova que o TSX gerado é código válido e usa os produtos
reais do dump; **não** prova integração com o starter FastStore oficial nem
compra em conta VTEX — essa prova é a homologação, descrita em
[guia-de-migracao.md](guia-de-migracao.md).

### 5. `npm run prova-real` — código real de terceiros (opcional)

```bash
npm run prova-real
```

> ⚠️ **Aviso:** este script **clona dois repositórios de terceiros** (Bagisto
> e vercel/commerce, clones shallow) para a pasta `prova-real/` — ignorada pelo
> git — e roda a análise FastStore sobre eles. Nenhum código de terceiros é
> executado, instalado ou commitado; a análise é leitura de texto. Precisa de
> rede e de Git, e baixa algumas centenas de MB. Opções: `-- --skip-clone` usa
> clones existentes e `-- --out pasta` muda onde clones e saídas ficam.

Os números medidos nessa prova (Bagisto: 4.462 arquivos, 530 rotas, 259
models, 193 páginas, 491 seções, 19 perguntas, IR válida em ~1,1 s) e as
perdas honestas estão registrados em [prova-real.md](prova-real.md). Rode só
se quiser reproduzir; para aprender o motor, as fixtures bastam.

## Primeira análise passo a passo (fixture)

Vamos fazer à mão o que a demo faz, para ver cada saída nascer. Todos os
comandos abaixo foram executados sobre a fixture e as saídas citadas são as
reais.

### Passo 1 — analisar para FastStore, com dados do dump

```bash
npm run cli -- analyze fixtures/mini-loja-laravel \
  --target faststore \
  --dump fixtures/mini-loja-laravel/dump.sql \
  --out demo-output-faststore
```

Saída no terminal:

```text
Fatia FastStore gerada em demo-output-faststore/ (store-ir-v1.json, relatorio-paridade.md + 25 artefatos no total)
Resumo mini-loja-laravel → faststore: 6 páginas, 23 seções, 7 regras, 15 rotas, 6 models, 7 tabelas, 25 artefatos, 1 perguntas para humano | dados do dump: 3 categorias, 6 produtos, 8 SKUs, 3 clientes, 4 pedidos, 2 cupons | IR store-ir/v1 válida
```

Leia o resumo como o inventário da loja: 6 páginas e 23 seções de vitrine, 7
regras de negócio como intenção, 15 rotas, 6 models, 7 tabelas — e **1 pergunta
para humano**, exatamente onde a loja guarda uma decisão que o motor não deve
tomar sozinho. Com o dump, a IR ganha os dados reais: 3 categorias, 6
produtos, 8 SKUs, 3 clientes, 4 pedidos e 2 cupons. A frase final, `IR
store-ir/v1 válida`, significa que o modelo passou na validação automática
(evidência em tudo, confiança entre 0 e 1, regra de confiança baixa com
pergunta, nenhuma chave sensível nos dados — detalhes em
[store-ir.md](store-ir.md)). Se a IR fosse inválida, o gerador nem rodaria e o
comando sairia com erro.

Sem `--dump`, a mesma análise lê só o código: páginas, seções, regras, rotas,
models e tabelas continuam lá, mas sem os registros do banco. Sem `--out`, o
relatório de paridade é impresso no terminal em vez de gravado em arquivo.

### Passo 2 — os outros destinos

```bash
npm run cli -- analyze fixtures/mini-loja-laravel --target shopify --out demo-output
npm run cli -- analyze fixtures/mini-loja-laravel --target vtex --out demo-output-vtex
```

Cada um gera `plano-migracao.json`, `relatorio-migracao.md` e 4 artefatos de
partida do destino. O resumo no terminal classifica cada item encontrado
(migrar como dado, gerar tema, gerar app, nativo, descartar, manual) e traz a
faixa de esforço heurística — na fixture, `109–469h`. **Essa faixa é triagem,
não orçamento**: ela soma estimativas por item classificado para ordenar a
conversa, e o próprio relatório diz isso. O que cada gerador produz está em
[geradores-e-importador.md](geradores-e-importador.md).

Note que `--dump` só alimenta a fatia FastStore hoje; combiná-lo com
`--target shopify` ou `--target vtex` é recusado com erro e código de saída 1.

### Passo 3 — dry-run da importação VTEX

Com a IR com dados em mãos, veja o que seria importado, sem chamar nada:

```bash
npm run cli -- import --target vtex --ir demo-output-faststore/store-ir-v1.json
```

O dry-run é o padrão: nenhuma chamada é feita, o relatório sai no terminal (ou
em arquivo, com `--report`) e a última linha resume o plano — na fixture,
`planejados=43`, em ordem de dependência: categorias, marca, produtos, SKUs,
preços, estoque, clientes, cupons e, por último, pedidos. Os avisos do
relatório são parte do resultado, não rodapé: payloads conferidos contra a
documentação oficial da VTEX mas ainda não validados contra conta real, marca
criada com o nome da loja para revisar, cupom sem promoção associada não
concede desconto, SKU nasce inativo, pedido histórico sem importação
documentada no OMS. Entender esses avisos antes de executar é o assunto de
[guia-de-migracao.md](guia-de-migracao.md).

Para ver a execução sem rede, o transporte mock roda o plano inteiro em
memória:

```bash
npm run cli -- import --target vtex \
  --ir demo-output-faststore/store-ir-v1.json \
  --state demo-output-faststore/vtex/import-state.json \
  --report demo-output-faststore/vtex/relatorio-importacao.md \
  --execute --mock
```

Rodar de novo com o mesmo `--state` atualiza os mesmos registros em vez de
duplicar — é a idempotência pelo mapa de IDs, a mesma que protege a execução
real.

## Anatomia da saída FastStore

A análise `--target faststore --out <pasta>` grava 25 artefatos na fixture
(o número varia com a loja: uma seção gerada a mais é um arquivo a mais). A
estrutura é sempre esta:

```text
<pasta-de-saida>/
  store-ir-v1.json            ← a Store IR completa (com dados, se houve --dump)
  loja.rhe                    ← a mesma loja na linguagem .rhe, SEM dados
  relatorio-paridade.md       ← o que conferir antes da virada
  faststore/
    src/
      pages/                  ← uma página TSX por tipo (Home, PLP, PDP, institucional…)
      components/sections/    ← uma seção TSX por seção gerada
      theme/tokens.ts         ← tokens visuais extraídos (cores, fontes, raios, espaçamentos)
      theme/tokens.css        ← os mesmos tokens como variáveis CSS
      preview.tsx             ← preview mínimo que renderiza as páginas com produtos do dump
    tsconfig.json             ← para provar que o gerado compila (verify:faststore)
    cms/content.json          ← conteúdo estruturado para o Headless CMS
    redirects.json            ← redirects 301 (URL antiga → nova)
    redirects.csv             ← os mesmos redirects em CSV
  vtex/
    import-plan.json          ← plano de importação em dry-run, passo a passo
    id-map.json               ← mapa de IDs origem→destino (targetId nasce null)
```

O que cada peça é, e o que ela **não** é:

| Arquivo | O que é | Cuidado |
| --- | --- | --- |
| `store-ir-v1.json` | O modelo único da loja: backend, regras, vitrine, tokens, SEO, integrações, perguntas e — com `--dump` — categorias, produtos, SKUs, clientes, pedidos e cupons | **Com dados, é arquivo sensível**: contém e-mail/documento de clientes para a importação. Não commitar, não compartilhar. Senha/hash/token nunca entram (descartados na leitura do dump) |
| `loja.rhe` | A especificação da loja em linguagem declarativa legível e editável, **sem dados de clientes/pedidos** | É o arquivo para revisar e versionar. Editou? Recompile (ver abaixo) |
| `relatorio-paridade.md` | Plano de conferência antes da virada: o que foi lido, regras com confiança, checklist de paridade, perguntas pendentes e limites da fatia | Nenhuma chamada foi feita à VTEX nesta etapa; nada foi importado ainda |
| `faststore/src/pages/*.tsx` | Páginas React geradas a partir da especificação (home, listagem, detalhe, institucional), compondo as seções geradas | Ponto de partida revisável, não vitrine final aprovada. Seções nativas/customizadas aparecem como comentário com o motivo |
| `faststore/src/components/sections/*.tsx` | Uma seção por componente, com o conteúdo real extraído (títulos, textos), classificação, evidência `arquivo:linha` no cabeçalho e props tipadas | Revisar layout, acessibilidade e ligação com dados reais antes de publicar |
| `faststore/src/theme/tokens.*` | Cores, fontes, raios, espaçamentos e breakpoints extraídos do CSS/Tailwind da origem | Conferir com a identidade visual; token não detectado não é inventado |
| `faststore/src/preview.tsx` | Preview verificável: compila com `tsc` e renderiza HTML no servidor com até 8 produtos reais do dump | Prova compilação/renderização isolada, não integração com o starter oficial |
| `faststore/cms/content.json` | Páginas e seções de conteúdo estruturadas para importar no Headless CMS | Nada foi publicado; é arquivo de partida em dry-run |
| `faststore/redirects.json` / `.csv` | Redirects 301 das URLs antigas para os endereços novos; redirect declarado no `.rhe` vence a heurística | Heurística de padrão VTEX: revisar slug a slug com dados reais antes de publicar |
| `vtex/import-plan.json` | Os 8 passos da importação (categorias → cupons/promoções) com payloads-modelo derivados dos campos detectados, contagens e reconciliação sugerida | Plano em dry-run: nenhuma chamada feita. Quem executa é o comando `import` |
| `vtex/id-map.json` | Mapa origem→destino com a estratégia de idempotência por item | `targetId` nasce `null`; quem preenche é a importação real, no arquivo de estado |

Nos destinos Shopify e VTEX IO, a saída é menor e tem outra forma:
`plano-migracao.json` + `relatorio-migracao.md` + 4 artefatos (Shopify: CSV de
produtos-template, CSV de redirects, seção Liquid e mapa de migração; VTEX IO:
mapeamento de catálogo, redirects JSON, `manifest.json` e `interfaces.json` do
app). Detalhes em [geradores-e-importador.md](geradores-e-importador.md).

## Como ler o relatório de paridade e as perguntas

O `relatorio-paridade.md` tem quatro blocos, nesta ordem:

1. **O que foi lido da origem** — leitores usados, contagens de rotas/models/
   tabelas, páginas (e quantas foram descartadas), seções por classificação
   (geradas, nativas, customizadas, conteúdo, descartadas), cada regra como
   intenção com a **confiança** e o destino sugerido na VTEX, integrações
   detectadas e, se houve dump, as contagens de dados, as colunas sensíveis
   descartadas na leitura, os primeiros clientes **mascarados** e os avisos do
   dump.
2. **O que conferir antes da virada** — o checklist de paridade em 7 itens:
   dados (contagens e somas), preço/desconto/frete (replay de pedidos
   históricos), URLs/SEO, vitrine, regras nos limiares, integrações e a virada
   em si (delta sync, janela, rollback). É a lista que transforma "gerado" em
   "provado"; o [guia de migração](guia-de-migracao.md) executa cada item.
3. **Divergências conhecidas e perguntas pendentes** — cada pergunta com tópico
   e confiança, e cada componente customizado a construir, com o motivo.
4. **Limites honestos desta fatia** — o que esta análise não prova: leitura
   heurística sem AST de PHP, nenhuma API real chamada, preview isolado,
   componentes como ponto de partida.

### Confiança, evidência e pergunta

Três conceitos aparecem em todo o relatório e em toda a IR:

- **Evidência** é o `arquivo:linha` de onde cada conclusão saiu, com um detalhe
  curto. Se você discordar de uma classificação, abra a evidência: é lá que o
  motor viu o sinal.
- **Confiança** é um número de 0 a 1 que o leitor atribui à própria conclusão.
  Não é probabilidade calibrada nem nota de qualidade da loja: é o quanto o
  sinal textual sustenta aquela leitura. Regra com confiança abaixo de 0,6
  **exige** pergunta para humano — sem ela, a validação da IR reprova e o
  gerador não roda. Seção abaixo de 0,6 gera aviso de revisão.
- **Pergunta** é a incerteza transformada em decisão humana explícita, com
  tópico, texto da pergunta, motivo, confiança e evidência. Na fixture há 1:
  um service sem regra/integração reconhecida, cujo destino o motor não chuta.
  No Bagisto real foram 19 perguntas para 491 seções — pergunta é exceção
  sinalizada, não o caminho normal.

Responder às perguntas é trabalho humano de revisão: a resposta entra editando
o `loja.rhe` (por exemplo, classificando a seção, declarando a regra ou o
redirect certo) e recompilando, como na próxima seção. Pergunta sem resposta
não bloqueia a geração dos artefatos, mas bloqueia a **virada** responsável: o
checklist do [guia de migração](guia-de-migracao.md) trata pergunta aberta como
critério de parada.

## Editar o `loja.rhe` e recompilar

O `loja.rhe` emitido pela análise é a especificação da loja **sem dados**,
pronta para revisão. O ciclo de edição é:

```bash
# 1. valide antes e depois de editar (erro sai com linha:coluna, exit != 0)
npm run cli -- check demo-output-faststore/loja.rhe

# 2. edite o arquivo: ajuste uma regra, um redirect, um token, uma classificação…

# 3. recompile para Store IR JSON validada
npm run cli -- compile demo-output-faststore/loja.rhe --out store-ir-compilada.json
```

E o caminho de volta, de qualquer IR JSON para `.rhe` canônico:

```bash
npm run cli -- decompile demo-output-faststore/store-ir-v1.json --out loja.rhe
```

> ⚠️ **Atenção à diferença:** o `loja.rhe` **da análise** omite os dados. Já o
> `decompile` de uma IR **com dados** inclui catálogo, clientes e pedidos no
> bloco `data` — para a ida e volta ser completa — e a CLI avisa no terminal:
> trate esse arquivo como sensível, igual ao JSON com dados. Não commite.

Um exemplo mínimo do que editar: a regra de frete grátis da loja de exemplo,
como ela aparece no [`examples/mini-loja.rhe`](../examples/mini-loja.rhe)
comentado:

```rhe
rule frete_gratis {
  kind shipping
  title "Frete grátis em compras a partir de R$ 299"
  when cart.subtotal >= 299.00
  then shipping = 0
  confidence 0.9
  evidence "app/Services/FreteService.php:10" "Retorna frete 0 a partir de R$ 299"
}
```

Se a loja mudou o limiar para R$ 249, você edita o `when`, roda `check` e
`compile`, e a IR recompilada carrega a regra nova com checagem de tipos na
condição (campo desconhecido ou comparar dinheiro com texto é erro de
compilação com linha e coluna, não regra errada em silêncio). Redirect
declarado no `.rhe` vence a heurística do gerador — é o jeito de corrigir uma
URL específica sem brigar com o padrão. A sintaxe completa, os blocos e os
erros estão em [linguagem-rhe.md](linguagem-rhe.md); confira o exemplo
compilando:

```bash
npm run cli -- check examples/mini-loja.rhe
# examples/mini-loja.rhe: linguagem .rhe válida, compila para Store IR v1.

npm run cli -- compile examples/mini-loja.rhe --out store-ir.json
# Compilado examples/mini-loja.rhe → store-ir.json | 7 regras, 5 páginas, 7 seções, 2 redirects | IR store-ir/v1 válida
```

## Primeira análise numa loja sua

O mesmo comando da fixture, apontando para o seu projeto. Antes, três
preparações que evitam surpresa:

1. **Use uma cópia do código**, sem `vendor/`/`node_modules/` se quiser
   acelerar — o scanner ignora essas pastas (e `.git/`, builds e caches) de
   qualquer forma, com limites de quantidade e tamanho e aviso do que ficou de
   fora. Você não precisa remover o `.env` da cópia: ele nunca é lido. Mas
   também não precisa incluí-lo.
2. **Exporte o dump MySQL** se quiser os dados reais na IR (categorias,
   produtos, SKUs, clientes, pedidos, cupons). O dump é parseado, nunca
   executado; colunas de senha/hash/token são descartadas na leitura. Trate o
   dump e a IR com dados como arquivos sensíveis desde já — ver
   [seguranca-e-privacidade.md](seguranca-e-privacidade.md).
3. **Escolha uma pasta de saída fora do repositório da loja** (ou ignorada pelo
   git), porque a IR com dados não deve ser commitada.

```bash
npm run cli -- analyze /caminho/da/minha-loja \
  --target faststore \
  --dump /caminho/seguro/dump.sql \
  --out /caminho/seguro/saida-faststore
```

Depois, nesta ordem:

1. Leia o **resumo** no terminal: páginas, seções, regras, rotas, models,
   tabelas, artefatos, perguntas e contagens do dump. Número muito fora do
   esperado (zero páginas numa loja com vitrine, por exemplo) é sinal para
   conferir o caminho analisado e os avisos do scanner na IR
   (`source.warnings`).
2. Abra o **`relatorio-paridade.md`**: regras detectadas com confiança,
   integrações, colunas sensíveis descartadas, avisos do dump e as perguntas.
3. Abra o **`loja.rhe`** e revise a especificação: regras, páginas,
   classificações, tokens e redirects. Corrija o que estiver errado editando e
   recompilando.
4. Rode o **dry-run da importação** e leia os avisos um a um.
5. Só então pense em homologação — seguindo o
   [guia de migração](guia-de-migracao.md), fase a fase, com checklist.

Origens lidas hoje: backend Laravel/PHP, vitrine Blade, React/Next, Vue/Nuxt,
Angular e dump MySQL. Destinos gerados hoje: FastStore (vitrine + plano VTEX),
artefatos Shopify, artefatos VTEX IO e o importador VTEX executável. O que é só
desenho de arquitetura — outros backends, outros bancos — está dito como
desenho em [arquitetura.md](arquitetura.md) e
[perguntas-frequentes.md](perguntas-frequentes.md), sem promessa de data.

## Próximos passos de leitura, por perfil

| Você é… | Leia nesta ordem |
| --- | --- |
| **Lojista / quem decide a migração** | [perguntas-frequentes.md](perguntas-frequentes.md) → [guia-de-migracao.md](guia-de-migracao.md) → [prova-real.md](prova-real.md) |
| **Dev que vai operar a migração** | [cli-e-api.md](cli-e-api.md) → [guia-de-migracao.md](guia-de-migracao.md) → [seguranca-e-privacidade.md](seguranca-e-privacidade.md) → [geradores-e-importador.md](geradores-e-importador.md) |
| **Dev que vai contribuir com o motor** | [arquitetura.md](arquitetura.md) → [store-ir.md](store-ir.md) → [leitores.md](leitores.md) → [linguagem-rhe.md](linguagem-rhe.md) |
| **Quem revisa regras e vitrine** | [linguagem-rhe.md](linguagem-rhe.md) → [store-ir.md](store-ir.md) → o `loja.rhe` da sua análise |
| **Quem cuida de dados e privacidade** | [seguranca-e-privacidade.md](seguranca-e-privacidade.md) → [guia-de-migracao.md](guia-de-migracao.md) |

O índice completo da documentação, com a ordem de leitura, está em
[README.md](README.md) (índice de `docs/`). A visão geral do projeto, com o
problema, o desenho e os números das fixtures, está no
[README da raiz](../README.md).
