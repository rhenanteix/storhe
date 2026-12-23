# Documentação da Sto**rhe**

A Sto**rhe** é um motor de migração de ecommerce: lê uma loja sob medida
inteira — código, banco de dados, regras de negócio, vitrine, integrações e
URLs — traduz a loja para a **Store IR**, o modelo único no meio do motor, e
gera a migração para a plataforma de destino. A Store IR tem forma legível e
editável: a **linguagem `.rhe`**, declarativa, com compilador e
descompilador próprios.

Esta documentação descreve o que o código realmente faz. Onde uma peça é
desenho de arquitetura ainda não construído, o documento diz isso com todas
as letras — a mesma legenda honesta do desenho de arquitetura: verde é
construído e provado por teste, âmbar está em construção e cinza é desenho.

## Por onde começar

| Você quer… | Leia nesta ordem |
| --- | --- |
| Rodar o motor pela primeira vez | [Primeiros passos](primeiros-passos.md) → [CLI e API](cli-e-api.md) |
| Migrar uma loja de verdade | [Guia de migração](guia-de-migracao.md) → [Segurança e privacidade](seguranca-e-privacidade.md) → [Geradores e importador](geradores-e-importador.md) |
| Entender e editar a linguagem `.rhe` | [Linguagem `.rhe`](linguagem-rhe.md) → [Store IR](store-ir.md) |
| Entender como o motor é feito | [Arquitetura](arquitetura.md) → [Leitores](leitores.md) → [Store IR](store-ir.md) |
| Contribuir com leitor ou gerador novo | [Leitores](leitores.md) (guia do SDK) → [Geradores e importador](geradores-e-importador.md) → [CONTRIBUTING](../CONTRIBUTING.md) |
| Saber o que já foi provado em código real | [Prova real](prova-real.md) |

## Documentos

### [Primeiros passos](primeiros-passos.md)

Instalação, requisitos, as demos que acompanham o repositório e a primeira
análise passo a passo: o que cada artefato gerado significa, como ler o
relatório de paridade e as perguntas para humano, e como editar o `loja.rhe`
gerado e recompilar.

### [Arquitetura](arquitetura.md)

O desenho do motor: as três dimensões de uma loja (backend e regras,
frontend e vitrine, dados), o scanner seguro, o contrato de leitores, a
Store IR no meio com a linguagem `.rhe`, geradores, importador e paridade.
Decisões de arquitetura e os porquês, mapa do código e o estado honesto de
cada peça — construído e provado, em construção ou só desenho.

### [Store IR](store-ir.md)

A representação intermediária campo a campo: a v0 do diagnóstico
Shopify/VTEX e a v1 da fatia FastStore, classificações de destino,
evidência e confiança, perguntas para humano, mapa de IDs e idempotência, e
a validação automática que reprova IR quebrada antes de qualquer artefato
nascer errado.

### [Linguagem `.rhe`](linguagem-rhe.md)

A referência completa da linguagem declarativa da Store IR: filosofia (sem
loops nem funções, e por quê), gramática formal em EBNF, cada bloco com
sintaxe, atributos, tipos e exemplo compilável, condições tipadas e efeitos
de regra, formas nomeadas para o que a linguagem não expressa, catálogo de
erros em português com causa e correção, compilador, descompilador e forma
canônica, ida e volta idêntica, editor VS Code e limites.

### [Leitores](leitores.md)

Como cada origem é lida: o scanner seguro e seus limites, e um capítulo por
leitor — Laravel, Blade, React/Next, Vue/Nuxt, Angular e dump MySQL — com
detecção, o que extrai, heurísticas, confiança, perguntas e limites
honestos. Inclui o guia para escrever um leitor novo pelo SDK de leitores,
com o contrato completo e exemplo mínimo.

### [Geradores e importador](geradores-e-importador.md)

O que cada destino recebe: vitrine FastStore gerada (páginas, seções,
tokens, conteúdo de CMS, redirects, preview que compila), artefatos Shopify
e VTEX IO, e o importador VTEX executável — dry-run por padrão, execução
contra mock ou API real com credenciais só de ambiente, estado persistido,
idempotência e retomada. Inclui o que os payloads já têm de conferido na
documentação oficial, o que ainda não foi validado contra conta real e como
escrever um gerador novo.

### [CLI e API](cli-e-api.md)

Referência completa de comandos e flags: `analyze`, `import`, `check`,
`compile`, `decompile`, `serve`, as demos e a prova real — com exemplos
reais, saídas e exit codes. E a API HTTP local: rotas, payloads, respostas,
erros e o aviso de segurança sobre não expor a API publicamente.

### [Segurança e privacidade](seguranca-e-privacidade.md)

As garantias por desenho: código lido e nunca executado, `.env` nunca lido,
integrações identificadas só por nome de chave, dump parseado sem executar
SQL, colunas de senha/hash/token descartadas na leitura, máscaras de dados
pessoais em relatório e log, quais arquivos são sensíveis e quais não são,
credenciais só por variável de ambiente — e o que não é garantido.

### [Guia de migração](guia-de-migracao.md)

O fluxo de trabalho de uma migração assistida de ponta a ponta, fase a
fase, com checklist: preparar, analisar, responder perguntas, revisar o
`.rhe`, gerar, dry-run, importar em homologação, reconciliar, compra de
teste, virada e rollback. Papéis do humano e do motor, critérios de pronto
e as armadilhas conhecidas ditas sem maquiagem.

### [Prova real](prova-real.md)

O motor rodado sobre código real de terceiros — Bagisto (Laravel modular) e
vercel/commerce (Next.js) — com números medidos, acertos, perdas e
invenções amostrados contra o código, as correções que a prova forçou, os
payloads VTEX conferidos contra a documentação oficial e o checklist exato
do que falta para a prova final em conta VTEX real.

### [Perguntas frequentes](perguntas-frequentes.md)

Respostas diretas: é CMS? Traduz código linha a linha? Promete zero erro?
Quais origens e destinos existem hoje? Precisa de conta VTEX? O que
acontece com checkout e admin próprios? Para onde vão os dados do cliente?
A `.rhe` é linguagem de programação geral?

## Outros documentos do repositório

- [`examples/mini-loja.rhe`](../examples/mini-loja.rhe) — exemplo completo e
  comentado da linguagem `.rhe`, descrevendo a loja de exemplo das fixtures.
- [`editors/vscode/`](../editors/vscode/) — extensão mínima do VS Code com
  highlight de sintaxe para `.rhe` (gramática TextMate, sem marketplace).
- [`docs/arquitetura-leitores-e-frontend.md`](arquitetura-leitores-e-frontend.md)
  — documento de desenho da arquitetura universal de leitores e do frontend
  como especificação de experiência.
- [`docs/plano-produto.md`](plano-produto.md) — plano de produto da fatia
  Laravel → VTEX/FastStore. É plano, não fato: o estado construído está em
  [Arquitetura](arquitetura.md) e na [Prova real](prova-real.md).
- [`CONTRIBUTING.md`](../CONTRIBUTING.md) — como rodar testes e demos,
  convenções e como propor leitor ou gerador novo.
