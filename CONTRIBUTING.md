# Contribuindo com a Sto**rhe**

Obrigado por querer construir junto. A Sto**rhe** é um motor de migração de
ecommerce em TypeScript strict sobre Node, sem dependência de runtime:
leitores de origem traduzem a loja para a Store IR, geradores de destino
geram a partir dela, e a linguagem `.rhe` é a forma legível e editável
dessa IR. A documentação completa está em [`docs/`](docs/README.md) —
comece por [Arquitetura](docs/arquitetura.md) para entender o desenho antes
de mexer no código.

## Preparando o ambiente

Requer Node.js 20 ou superior.

```bash
npm install
npm run typecheck
npm test
```

A suíte completa roda build + testes com o test runner do próprio Node.
Ela precisa estar verde antes e depois da sua mudança: **53/53 testes** é o
estado atual.

Demos que exercitam o motor de ponta a ponta nas lojas de exemplo:

```bash
npm run demo            # Shopify, VTEX e FastStore com dump + importação mock
npm run demo:frontends  # vitrine Next, Nuxt e Angular gerando FastStore que compila
npm run demo:rhe        # análise emite loja.rhe, check e compile de volta
npm run verify:faststore
npm run prova-real      # clona Bagisto e vercel/commerce e analisa (rede; pasta ignorada pelo git)
```

## Convenções do projeto

- **TypeScript strict, zero dependência de runtime.** React e tipos são
  devDependencies só para provar que o FastStore gerado compila e
  renderiza. Não adicione dependência de runtime sem discutir antes.
- **Português do Brasil** em documentação, mensagens de erro, relatórios e
  comentários que explicam decisão. Nomes de código seguem o domínio
  (Store IR, leitor, gerador, evidência, confiança).
- **Marca sempre Sto\*\*rhe\*\***, com o `rhe` em negrito em texto
  formatável. Identificadores sem formatação usam `storhe` em minúsculas.
- **Evidência e confiança em tudo.** Item novo na IR carrega
  `arquivo:linha` de onde veio e confiança de 0 a 1. Incerteza vira
  pergunta para humano, nunca chute silencioso.
- **Nunca ler `.env`, nunca executar código da loja analisada.** O scanner
  nem entrega arquivo `.env` aos leitores; integração se identifica por
  nome de chave de config ou dependência, nunca por valor.
- **Nunca commitar dado real nem segredo.** Dump de loja, `store-ir-v1.json`
  com dados, `.rhe` com bloco `data`, estado de importação e credencial de
  qualquer plataforma ficam fora do repositório. Fixture é fictícia e
  mínima; trecho de código de terceiros não entra — teste de correção usa
  trecho sintético derivado do padrão, como na
  [prova real](docs/prova-real.md).
- **Limite honesto documentado como limite.** Se a leitura é heurística,
  diga. Se o payload não foi validado contra conta real, rotule. Nada de
  promessa que o teste não prova.
- **Teste junto com a mudança.** Correção de leitor/gerador/compilador vem
  com teste que falha antes e passa depois, no arquivo de teste da área
  (`tests/mvp.test.ts`, `tests/faststore-slice.test.ts`,
  `tests/pacote-testavel.test.ts`, `tests/frontend-readers.test.ts`,
  `tests/rhe-language.test.ts`, `tests/prova-real.test.ts`).
- **Exemplo em documentação tem que rodar.** Comando e código `.rhe`
  citados em `docs/` são executados/compilados antes de entrar.

## Propondo um leitor novo

Origem nova entra pelo SDK de leitores, sem tocar no núcleo nem nos
geradores: implemente o contrato `StoreReader` de `src/readers/sdk.ts`
(`id`, `name`, `capabilities` por dimensão com profundidade honesta,
`supports`, `read` devolvendo fragmento da Store IR com evidência e
confiança), registre em `src/readers/registry.ts` e traga fixture mínima
comparável às existentes em `fixtures/` com testes de leitura, ambiguidade
virando pergunta e segredo de `.env` fora da IR. O guia completo está em
[Leitores](docs/leitores.md).

Antes de abrir a proposta, vale registrar: qual dimensão o leitor cobre
(backend, frontend ou dados), como ele detecta a origem, o que extrai, onde
a heurística perde e que perguntas ele gera quando não sabe.

## Propondo um gerador novo

Destino novo consome **só a Store IR** — nunca o código de origem. O
gerador produz artefatos (`filename` + conteúdo) rotulados com honestidade:
plano e dry-run são plano e dry-run, nunca "importado". Importação
executável segue o padrão do importador VTEX: dry-run por padrão,
credenciais só de variável de ambiente, estado persistido só com IDs,
idempotência pelo mapa de IDs e retomada após falha. Detalhes em
[Geradores e importador](docs/geradores-e-importador.md).

## Mexendo na linguagem `.rhe`

A sintaxe vive em `src/rhe/parser.ts` (lexer + parser) e a semântica em
`src/rhe/compile.ts`; o descompilador canônico fica em
`src/rhe/decompile.ts`. Mudança de sintaxe precisa manter a ida e volta
idêntica provada por teste, erro em português com linha:coluna e trecho
apontado, e a referência em [Linguagem `.rhe`](docs/linguagem-rhe.md)
atualizada no mesmo commit — incluindo a gramática EBNF e o catálogo de
erros. A linguagem é declarativa por desenho: loop, função e lógica
arbitrária não entram, porque é a análise estática que permite provar
paridade.

## Antes de enviar

1. `npm run typecheck` verde.
2. `npm test` verde, com teste novo cobrindo a mudança.
3. Demos da área afetada rodando (`demo`, `demo:frontends`, `demo:rhe`).
4. Documentação atualizada se comportamento, comando ou sintaxe mudou.
5. Varredura manual do diff: nenhum segredo, nenhum dado real, nenhum
   caminho absoluto da sua máquina, nenhuma promessa sem prova.
