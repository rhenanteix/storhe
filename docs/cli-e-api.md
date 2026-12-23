# CLI e API da Sto**rhe**

Referência completa da linha de comando e da API HTTP local: scripts npm,
comandos, flags, saídas, códigos de saída (exit codes) e exemplos reais
executados sobre as lojas de exemplo do repositório. Para o passo a passo de
uso, comece por [primeiros-passos.md](primeiros-passos.md); para operar uma
migração inteira, [guia-de-migracao.md](guia-de-migracao.md).

Há duas formas equivalentes de chamar a CLI:

```bash
# via npm (compila antes, sempre): repare no "--" separando os argumentos
npm run cli -- analyze fixtures/mini-loja-laravel --target faststore --out saida

# direto no build (depois de npm run build): é a forma que a ajuda imprime
node dist/src/cli.js analyze fixtures/mini-loja-laravel --target faststore --out saida
```

Os exemplos deste documento usam a forma `npm run cli --`, que garante o build
atual. Requer Node.js 20 ou superior; nenhum comando de análise pede conta,
credencial ou rede.

## Scripts npm

Definidos no `package.json` da raiz:

| Script | O que faz |
| --- | --- |
| `npm run build` | Compila o TypeScript para `dist/` (`tsc -p tsconfig.json`) |
| `npm run typecheck` | Checa os tipos sem emitir arquivo (`tsc --noEmit`) |
| `npm test` | Compila e roda a suíte (`node --test` sobre `dist/tests/`). Hoje: **53/53 testes** |
| `npm run cli -- <comando>` | Compila (silencioso) e roda a CLI com os argumentos depois do `--` |
| `npm run demo` | Demo completa na fixture Laravel: análises Shopify, VTEX e FastStore com dump, importação contra o mock e verificação do FastStore gerado |
| `npm run demo:frontends` | Análises FastStore das fixtures Next, Nuxt e Angular + prova de que o FastStore das três origens compila |
| `npm run demo:rhe` | Análise FastStore com dump, `check` do `loja.rhe` emitido, `compile` de volta para IR e `check` do exemplo `examples/mini-loja.rhe` |
| `npm run verify:faststore` | `tsc --noEmit` sobre `demo-output-faststore/faststore/` — prova que o gerado compila. Depende de a demo/análise FastStore já ter rodado |
| `npm run prova-real` | Clona Bagisto e vercel/commerce (shallow, em `prova-real/`, ignorado pelo git) e analisa os dois. Aceita `-- --skip-clone` e `-- --out pasta`. **Baixa código de terceiros** (nunca executado nem commitado); números e limites em [prova-real.md](prova-real.md) |
| `npm run serve` | Compila e sobe a API HTTP local (equivalente a `cli -- serve`, sem `--port`) |

## Visão geral dos comandos

```text
analyze <pasta> --target shopify|vtex|faststore [--dump dump.sql] [--out pasta]
import --target vtex --ir store-ir-v1.json [--state estado.json]
       [--report relatorio.md] [--dry-run | --execute [--mock]]
compile loja.rhe [--out store-ir.json]
decompile store-ir-v1.json [--out loja.rhe]
check loja.rhe
serve [--port 3333]
```

| Situação | Comportamento | Exit code |
| --- | --- | --- |
| Nenhum comando | Imprime a ajuda (uso + exemplo da demo) | **0** |
| Comando desconhecido | Imprime a mesma ajuda | **1** |
| Erro de uso (flag faltando, caminho inexistente, combinação inválida) | Mensagem de erro em português no stderr (alguns casos também imprimem a ajuda) | **1** |
| Erro durante a execução (IR inválida, dump acima do limite, estado inválido…) | Mensagem do erro no stderr | **1** |
| Sucesso | Resumo no stdout (e arquivos, quando `--out`/`--report` foram pedidos) | **0** |

A ajuda impressa, exatamente como sai hoje:

```text
Uso:
  node dist/src/cli.js analyze <pasta-do-projeto> --target shopify|vtex|faststore [--dump dump.sql] [--out pasta-de-saida]
  node dist/src/cli.js import --target vtex --ir store-ir-v1.json [--state estado.json] [--report relatorio.md] [--dry-run | --execute [--mock]]
  node dist/src/cli.js compile loja.rhe [--out store-ir.json]
  node dist/src/cli.js decompile store-ir-v1.json [--out loja.rhe]
  node dist/src/cli.js check loja.rhe
  node dist/src/cli.js serve [--port 3333]

Exemplo (demo): npm run demo
```

## `analyze` — ler a loja e gerar a migração

```bash
npm run cli -- analyze <pasta-do-projeto> --target shopify|vtex|faststore [--dump dump.sql] [--out pasta-de-saida]
```

Lê o projeto de origem (código lido, nunca executado; `.env` nunca lido —
[seguranca-e-privacidade.md](seguranca-e-privacidade.md)) e gera o destino
pedido. São dois caminhos internos diferentes, e a saída muda conforme o
`--target`:

### `--target faststore` — a fatia completa

Scanner → leitores (Laravel, Blade, React/Next, Vue/Nuxt, Angular) → Store IR
v1 validada → gerador FastStore + plano VTEX + relatório de paridade. Com
`--dump`, a IR ganha os dados reais do MySQL.

| Flag | Obrigatória | Efeito |
| --- | --- | --- |
| `<pasta>` (posicional) | Sim | Pasta do projeto a analisar. Precisa existir e ser diretório |
| `--target faststore` | Sim | Escolhe esta fatia |
| `--dump <arquivo.sql>` | Não | Dump MySQL local: categorias, produtos, SKUs, clientes, pedidos e cupons entram na IR. Senha/hash/token descartados na leitura. **Só funciona com `--target faststore`** |
| `--out <pasta>` | Não | Grava os artefatos na pasta (criada se não existir, com subpastas). **Sem `--out`, o relatório de paridade é impresso no terminal** e nenhum arquivo é gravado |

Com `--out`, a saída na fixture Laravel com dump é:

```text
Fatia FastStore gerada em demo-output-faststore/ (store-ir-v1.json, relatorio-paridade.md + 25 artefatos no total)
Resumo mini-loja-laravel → faststore: 6 páginas, 23 seções, 7 regras, 15 rotas, 6 models, 7 tabelas, 25 artefatos, 1 perguntas para humano | dados do dump: 3 categorias, 6 produtos, 8 SKUs, 3 clientes, 4 pedidos, 2 cupons | IR store-ir/v1 válida
```

A anatomia completa da pasta gerada (`store-ir-v1.json`, `loja.rhe`,
`relatorio-paridade.md`, `faststore/`, `vtex/`) está em
[primeiros-passos.md](primeiros-passos.md#anatomia-da-saída-faststore). Sem
`--dump`, o trecho `dados do dump: …` some do resumo e a IR não tem bloco de
dados. Se a Store IR gerada for inválida, o comando falha **antes** de gerar
artefato, com a lista de erros de validação, e sai com código 1 — gerador não
roda sobre IR quebrada.

### `--target shopify` e `--target vtex` — plano e artefatos de partida

Scanner → inventário → classificação item a item → gerador do destino. Gera
diagnóstico e arquivos de partida; **não importa nada** em nenhuma plataforma.

| Flag | Obrigatória | Efeito |
| --- | --- | --- |
| `<pasta>` (posicional) | Sim | Pasta do projeto a analisar |
| `--target shopify\|vtex` | Sim | Escolhe o destino dos artefatos |
| `--out <pasta>` | Não | Grava `plano-migracao.json`, `relatorio-migracao.md` e os artefatos. **Sem `--out`, o relatório é impresso no terminal** |
| `--dump` | — | **Recusado** nestes destinos (ver erros abaixo) |

Saídas reais na fixture:

```bash
npm run cli -- analyze fixtures/mini-loja-laravel --target shopify --out demo-output
# Plano gerado em demo-output/ (plano-migracao.json, relatorio-migracao.md + 4 artefatos)
# Resumo mini-loja-laravel → shopify: 8 entidades, 15 rotas, 7 regras, 2 integrações | migrar-dado=7 tema=12 app=6 nativo=4 descartar=9 manual=3 | esforço estimado 109–469h (heurística)

npm run cli -- analyze fixtures/mini-loja-laravel --target vtex --out demo-output-vtex
# Plano gerado em demo-output-vtex/ (plano-migracao.json, relatorio-migracao.md + 4 artefatos)
# Resumo mini-loja-laravel → vtex: 8 entidades, 15 rotas, 7 regras, 2 integrações | migrar-dado=7 tema=12 app=6 nativo=4 descartar=9 manual=3 | esforço estimado 109–469h (heurística)
```

Os 4 artefatos de cada destino:

| Destino | Arquivos gerados (além de plano e relatório) |
| --- | --- |
| Shopify | `shopify-products-template.csv`, `shopify-redirects.csv`, `sections/featured-collection-migracao.liquid`, `shopify-migration-map.json` |
| VTEX IO | `vtex-catalog-mapping.json`, `vtex-redirects.json`, `vtex-io-app/manifest.json`, `vtex-io-app/store/interfaces.json` |

A faixa `esforço estimado …h (heurística)` soma estimativas por item
classificado. É **triagem para ordenar a conversa, não orçamento** — o próprio
plano carrega essa nota, e o relatório repete que revisão humana é obrigatória.

### Erros do `analyze` (todos com exit code 1)

| Situação | Mensagem |
| --- | --- |
| Sem a pasta (ou primeiro argumento é flag) | `Informe a pasta do projeto a analisar.` + ajuda |
| `--target` ausente ou diferente de `shopify`/`vtex`/`faststore` | `Informe --target shopify, vtex ou faststore.` |
| Pasta inexistente ou não é diretório | `Pasta não encontrada: <caminho>` |
| `--dump` com `--target shopify`/`vtex` | `--dump hoje alimenta a fatia faststore (Store IR v1 com dados). Use --target faststore.` |
| Arquivo de dump inexistente | `Dump não encontrado: <caminho>` |
| Store IR inválida (fatia FastStore) | `Store IR v1 inválida, gerador não rodou:` + lista de erros |
| Dump acima dos limites de leitura | Erro do leitor de dump (ex.: excede o limite de bytes; leitura recusada por segurança) |

## `import` — importação VTEX executável

```bash
npm run cli -- import --target vtex --ir store-ir-v1.json \
  [--state estado.json] [--report relatorio.md] [--dry-run | --execute [--mock]]
```

Executa o plano de importação a partir de uma Store IR **com dados** (gerada
pela análise FastStore com `--dump`), em ordem de dependência:

```text
categorias → marca → produtos → SKUs → preços → estoque → clientes → cupons → pedidos (por último)
```

Pedidos vão por último de propósito: pedido histórico não tem endpoint
documentado de importação no OMS VTEX, e o transporte HTTP **recusa** esse
recurso com erro explícito em vez de chamar endpoint inventado — a recusa não
pode bloquear o restante da migração. No dry-run e no mock, o payload do pedido
existe para replay e reconciliação. Os detalhes de payload, ordem e recusas
conhecidas estão em [geradores-e-importador.md](geradores-e-importador.md) e
[prova-real.md](prova-real.md).

### Flags

| Flag | Obrigatória | Efeito |
| --- | --- | --- |
| `--target vtex` | Sim | Único importador executável hoje. Qualquer outro valor é recusado |
| `--ir <arquivo.json>` | Sim | Store IR v1 com dados. Sem bloco de dados, a importação falha pedindo a análise com `--dump` |
| `--dry-run` | Não | **É o padrão** quando `--execute` não é passado: monta os payloads, valida referências e **não chama transporte nenhum**. Não grava estado |
| `--execute` | Não | Executa de verdade. Sem `--mock`, exige credenciais VTEX **só de variáveis de ambiente** (abaixo); sem elas, recusa antes de qualquer chamada |
| `--mock` | Não | Com `--execute`, executa contra o transporte em memória (teste/demo, sem rede). Sem `--execute`, não tem efeito: continua dry-run |
| `--state <arquivo.json>` | Não | Arquivo de estado origem→destino. Se existir, é lido e validado; em execução, é **regravado após cada item concluído** (escrita atômica via arquivo temporário + rename), o que permite retomar após falha sem duplicar. Em dry-run, o estado é lido (para montar payloads com os IDs conhecidos), mas **nada é gravado** |
| `--report <arquivo.md>` | Não | Grava o relatório de importação em Markdown no caminho. Sem a flag, o relatório é impresso no terminal |

Combinações e regras que a CLI impõe:

- `--dry-run` junto com `--execute` → erro `Use --dry-run ou --execute, não os dois.`, exit 1.
- Estado de outro transporte: executar com `--mock` usando um estado gravado
  pela execução real (ou o contrário) falha com erro explicando que o estado
  pertence a outro transporte — use outro arquivo de estado para não misturar
  destinos. Estado vazio não tem esse problema.
- Arquivo de estado inválido (versão, destino ou formato errados) → erro
  `Arquivo de estado inválido: <caminho>`, exit 1.
- IR sem dados → erro pedindo a análise com `--dump`, exit 1.

### Credenciais: só ambiente, nunca arquivo

A execução real lê exatamente estas variáveis de ambiente:

| Variável | Obrigatória | Uso |
| --- | --- | --- |
| `VTEX_ACCOUNT` | Sim | Nome da conta (só letras, números e hífen; validado) |
| `VTEX_APP_KEY` | Sim | App key da conta |
| `VTEX_APP_TOKEN` | Sim | App token da conta |
| `VTEX_WAREHOUSE_ID` | Não | Warehouse de estoque. Padrão `1_1` — **confirme o ID real na conta** antes de executar |

Sem as três obrigatórias, a execução é recusada antes de qualquer chamada,
com a lista do que falta, e sai com código 1:

```text
Execução real recusada: faltam variáveis de ambiente VTEX_ACCOUNT, VTEX_APP_KEY, VTEX_APP_TOKEN. Defina-as no ambiente (nunca em arquivo do repo) ou use --dry-run / --mock.
```

Credencial nunca é lida de arquivo, nunca vai para o estado, o relatório ou o
log — inclusive nas mensagens de erro da API, que trazem método, URL, status e
corpo truncado, sem headers. Ver
[seguranca-e-privacidade.md](seguranca-e-privacidade.md).

### Saída e códigos de saída

Ao final, a CLI imprime (e, com `--report`, grava) o relatório Markdown —
tabela por recurso (criados/atualizados/planejados/erros), erros item a item,
clientes **mascarados** e os avisos da importação — e uma linha de resumo:

```bash
# dry-run na fixture
npm run cli -- import --target vtex --ir demo-output-faststore/store-ir-v1.json
# Importação VTEX (dry-run, transporte nenhum (dry-run)): status planejado | criados=0 atualizados=0 planejados=43 erros=0
```

| Status no relatório | Significado | Exit code |
| --- | --- | --- |
| `planejado` | Dry-run: tudo montado, nada chamado | 0 |
| `concluido` | Execução terminou todos os itens sem erro | 0 |
| `interrompido` | Um item falhou; a execução parou nele, com o estado salvo até o item anterior | **1** |

No `interrompido`, o aviso do relatório diz em qual item parou
(`Execução interrompida em <recurso>:<id>. …`). Rodar o mesmo comando de novo,
com o mesmo `--state`, retoma dali: itens já importados são atualizados pelo
`targetId` gravado em vez de duplicados. É esse o comportamento esperado
também na execução real com pedido histórico: tudo entra, o pedido recusa por
desenho, o status sai `interrompido` com exit 1 — e a decisão sobre o
histórico é registrada com o cliente, não contornada pelo motor. O passo a
passo operacional está em [guia-de-migracao.md](guia-de-migracao.md).

Exemplos completos:

```bash
# 1) dry-run com relatório em arquivo (nada é chamado)
npm run cli -- import --target vtex \
  --ir demo-output-faststore/store-ir-v1.json \
  --report demo-output-faststore/vtex/relatorio-importacao.md

# 2) execução contra o mock, com estado (rodar 2x atualiza, não duplica)
npm run cli -- import --target vtex \
  --ir demo-output-faststore/store-ir-v1.json \
  --state demo-output-faststore/vtex/import-state.json \
  --report demo-output-faststore/vtex/relatorio-importacao.md \
  --execute --mock

# 3) execução real: credenciais só de ambiente
VTEX_ACCOUNT=minha-loja VTEX_APP_KEY=... VTEX_APP_TOKEN=... VTEX_WAREHOUSE_ID=1_1 \
  npm run cli -- import --target vtex \
    --ir demo-output-faststore/store-ir-v1.json \
    --state estado-vtex.json \
    --report relatorio-importacao.md \
    --execute
```

> ⚠️ Os endpoints e payloads foram conferidos contra a documentação oficial
> da VTEX, mas **ainda não foram validados contra uma conta VTEX real**. A
> primeira execução real é validação assistida em homologação, conferindo
> recurso a recurso — não rode direto em produção. O checklist está em
> [prova-real.md](prova-real.md) e no [guia de migração](guia-de-migracao.md).

## `check`, `compile` e `decompile` — a linguagem `.rhe`

A `.rhe` é a Store IR em sintaxe declarativa legível e editável. Referência da
linguagem em [linguagem-rhe.md](linguagem-rhe.md); exemplo comentado em
[`examples/mini-loja.rhe`](../examples/mini-loja.rhe).

### `check` — validar sem gerar nada

```bash
npm run cli -- check examples/mini-loja.rhe
# examples/mini-loja.rhe: linguagem .rhe válida, compila para Store IR v1.
```

Valida sintaxe, tipos das condições e a IR resultante. Em erro, imprime
`<arquivo>: <mensagem>` no stderr — a mensagem traz linha e coluna — e sai com
código **1**, o que permite usar em CI. Arquivo ausente ou não informado
também sai com 1.

### `compile` — `.rhe` → Store IR JSON

```bash
npm run cli -- compile examples/mini-loja.rhe --out store-ir.json
# Compilado examples/mini-loja.rhe → store-ir.json | 7 regras, 5 páginas, 7 seções, 2 redirects | IR store-ir/v1 válida
```

| Flag | Efeito |
| --- | --- |
| `--out <arquivo.json>` | Grava a IR compilada (cria as pastas do caminho). Sem `--out`, o JSON é impresso no terminal |

Erro de sintaxe/tipo ou IR final inválida → mensagem com linha:coluna no
stderr, exit 1, nenhum arquivo gravado.

### `decompile` — Store IR JSON → `.rhe` canônico

```bash
npm run cli -- decompile demo-output-faststore/store-ir-v1.json --out loja.rhe
# Descompilado demo-output-faststore/store-ir-v1.json → loja.rhe (2144 linhas de .rhe)
# Aviso: o .rhe inclui os dados da IR (clientes/pedidos) — trate como arquivo sensível.
```

| Flag | Efeito |
| --- | --- |
| `--out <arquivo.rhe>` | Grava o `.rhe` canônico (cria as pastas do caminho). Sem `--out`, o texto é impresso no terminal |

> ⚠️ **Arquivo sensível:** se a IR tem dados, o `.rhe` descompilado inclui o
> bloco `data` completo (catálogo, clientes, pedidos) para a ida e volta ser
> idêntica — e a CLI avisa, como no exemplo acima. Não commite nem compartilhe.
> O `loja.rhe` emitido pela **análise** é diferente: ele omite os dados de
> propósito. Ver [seguranca-e-privacidade.md](seguranca-e-privacidade.md).

Se o arquivo não for uma Store IR v1 (`version` diferente de `store-ir/v1`), o
comando recusa com erro e exit 1. A ida e volta é provada por teste:
descompilar → compilar → descompilar produz o mesmo texto, e a IR recompilada é
idêntica à original, inclusive com dados.

## `serve` — API HTTP local

```bash
npm run cli -- serve [--port 3333]
# ou
npm run serve
```

| Flag / variável | Efeito |
| --- | --- |
| `--port <número>` | Porta de escuta. Vence a variável de ambiente |
| `PORT` (ambiente) | Porta, quando `--port` não é passado |
| (nenhum dos dois) | Porta padrão **3333** |

Ao subir, imprime `API ouvindo em http://127.0.0.1:<porta> (GET /health, POST /analyze)`.
O bind é **sempre `127.0.0.1`** — só a própria máquina alcança a API. Não há
flag para mudar o host, e isso é desenho, não esquecimento (ver o aviso de
segurança abaixo).

## API HTTP

Duas rotas, Node puro, sem framework e sem autenticação — porque ela é local
por desenho. Todas as respostas são JSON
(`content-type: application/json; charset=utf-8`).

### `GET /health`

```bash
curl http://127.0.0.1:3333/health
```

```json
{"status":"ok","service":"storhe","version":"0.1.0"}
```

### `POST /analyze`

Analisa um projeto **local** e devolve o resultado no corpo da resposta, sem
gravar arquivo. Corpo JSON:

| Campo | Tipo | Obrigatório | Significado |
| --- | --- | --- | --- |
| `path` | string | Sim | Caminho local da pasta do projeto a analisar |
| `target` | string | Sim | `shopify`, `vtex` ou `faststore` |
| `dumpPath` | string | Não | Caminho local do dump `.sql`. Só com `target: "faststore"` |

Exemplo — fatia FastStore com dump:

```bash
curl -X POST http://127.0.0.1:3333/analyze \
  -H 'content-type: application/json' \
  -d '{
    "path": "fixtures/mini-loja-laravel",
    "target": "faststore",
    "dumpPath": "fixtures/mini-loja-laravel/dump.sql"
  }'
```

Resposta `200` para `target: "faststore"`:

| Campo | Conteúdo |
| --- | --- |
| `target` | `"faststore"` |
| `storeIr` | A Store IR v1 completa (com dados, se `dumpPath` foi informado) |
| `validation` | Resultado da validação da IR (`valid`, `errors`, `warnings`) |
| `artifacts` | Os artefatos gerados (nome, tipo, descrição e conteúdo de cada um) |
| `summary` | Contagens: páginas, seções, regras, rotas, models, tabelas, artefatos, perguntas e, com dump, `dataCounts` |
| `reportMarkdown` | O relatório de paridade em Markdown |

Exemplo — destino Shopify (o mesmo vale para `vtex`):

```bash
curl -X POST http://127.0.0.1:3333/analyze \
  -H 'content-type: application/json' \
  -d '{"path": "fixtures/mini-loja-laravel", "target": "shopify"}'
```

Resposta `200` para `shopify`/`vtex`: `{ "plan": …, "reportMarkdown": … }` —
o plano de migração completo (inventário, classificações, resumo com a faixa
de esforço heurística e artefatos) e o relatório em Markdown. É o mesmo
conteúdo que a CLI grava em `plano-migracao.json` e `relatorio-migracao.md`,
só que na resposta HTTP.

### Erros da API

Corpo de erro sempre no formato `{ "error": "<mensagem em português>" }`:

| Status | Situação | Mensagem |
| --- | --- | --- |
| 400 | Corpo não é JSON válido (ou passa do limite de corpo, abaixo) | `JSON inválido no corpo da requisição.` |
| 400 | `path` ausente, vazio ou não é string | `Informe "path": caminho local do projeto a analisar.` |
| 400 | `target` diferente de `shopify`/`vtex`/`faststore` | `Informe "target": "shopify", "vtex" ou "faststore".` |
| 400 | `path` não existe ou não é pasta | `Caminho não existe ou não é uma pasta.` |
| 400 | `dumpPath` presente mas não é string | `"dumpPath" deve ser o caminho local do dump .sql.` |
| 400 | `dumpPath` com `target` diferente de `faststore` | `"dumpPath" alimenta a fatia faststore; use target "faststore".` |
| 400 | Arquivo de dump não encontrado | `Dump não encontrado no caminho informado.` |
| 404 | Qualquer outra rota ou método | `Rota não encontrada. Use GET /health ou POST /analyze.` |
| 500 | Erro inesperado durante a análise (ex.: IR inválida, dump acima do limite) | A mensagem do erro |

Limite de corpo: **64 KB**. Requisição maior que isso é recusada na leitura do
corpo e cai no `400` de JSON inválido. O limite é folgado para o uso previsto —
o corpo carrega só caminhos e o destino, nunca o projeto.

### Aviso de segurança da API

A API analisa **caminho local da máquina onde ela roda**, sem autenticação.
Quem alcança a porta pode mandar analisar qualquer pasta legível pelo processo
e receber o resultado — inclusive a Store IR **com dados de clientes**, se
apontar para um dump. Por isso o bind é fixo em `127.0.0.1`.

**Não exponha esta API publicamente** (nem por proxy, túnel ou bind manual)
sem antes trocar "caminho local" por upload/clone isolado em worker com
sandbox, autenticação e limites por usuário. Hoje, o uso correto é local:
ferramenta na máquina de quem opera a migração, integrada a scripts e editores
da própria máquina. As garantias e os limites completos estão em
[seguranca-e-privacidade.md](seguranca-e-privacidade.md).

## Resumo de exit codes

| Comando | 0 | 1 |
| --- | --- | --- |
| (sem comando) | Ajuda impressa | — |
| Comando desconhecido | — | Ajuda impressa |
| `analyze` | Análise gerada (arquivos ou relatório no terminal) | Uso inválido, caminho/dump inexistente, `--dump` em destino errado, IR inválida, dump acima do limite |
| `import` | Status `planejado` (dry-run) ou `concluido` | Uso inválido, IR sem dados, estado inválido/de outro transporte, credencial de ambiente faltando, status `interrompido` |
| `check` | `.rhe` válido | Arquivo ausente ou erro de sintaxe/tipo/IR (com linha:coluna) |
| `compile` | IR JSON gerada | Arquivo ausente ou erro de compilação |
| `decompile` | `.rhe` gerado (com aviso, se houver dados) | Arquivo ausente ou não é Store IR v1 |
| `serve` | Fica escutando em `127.0.0.1` até ser interrompido | — (erro de porta ocupada encerra o processo com erro do Node) |

## Veja também

- [primeiros-passos.md](primeiros-passos.md) — instalação, demos e a primeira análise passo a passo
- [guia-de-migracao.md](guia-de-migracao.md) — o fluxo ponta a ponta usando estes comandos
- [linguagem-rhe.md](linguagem-rhe.md) — referência da linguagem `.rhe`
- [geradores-e-importador.md](geradores-e-importador.md) — o que cada gerador e o importador fazem por dentro
- [seguranca-e-privacidade.md](seguranca-e-privacidade.md) — garantias, arquivos sensíveis e o que não é garantido
- [README.md](README.md) — índice da documentação
