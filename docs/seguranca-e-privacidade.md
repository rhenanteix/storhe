# Segurança e privacidade na Sto**rhe**

A Sto**rhe** lê o código inteiro de uma loja e, quando você informa o dump do
banco, os dados reais de catálogo, clientes e pedidos. Este documento diz
exatamente o que o motor faz para proteger esse material, quais arquivos
continuam sensíveis mesmo com essas proteções, o que **não** é garantido e as
boas práticas de quem opera uma migração com dado de cliente.

O princípio é minimização por desenho: o motor só lê o que precisa para
inventariar a loja, descarta segredo na fronteira da leitura (antes de ele
poder vazar para relatório ou artefato) e transforma incerteza em pergunta em
vez de chute. Cada garantia abaixo corresponde a comportamento do código, com
teste na suíte; cada limite é dito como limite.

## Código lido, nunca executado

Nenhum código da loja de origem é executado em nenhuma etapa:

- A análise é **leitura de texto**: o scanner lê arquivos como texto e os
  leitores aplicam heurística determinística em TypeScript sobre esse texto.
  Não há `eval`, não há inclusão de arquivo PHP, não há build do projeto
  analisado, não há instalação das dependências dele.
- O dump MySQL é **parseado, nunca executado**: o leitor interpreta
  `CREATE TABLE` e `INSERT` como texto e ignora os demais comandos (`SET`,
  `LOCK TABLES`, `USE`, `DROP`, `ALTER`, `CREATE INDEX`…) contando-os como
  ignorados. Nenhum SQL roda contra banco nenhum.
- A prova real sobre código de terceiros segue a mesma regra: clona e lê,
  nunca instala nem executa — ver [prova-real.md](prova-real.md).

Isso significa que analisar uma loja não roda o código dela na sua máquina.
Não significa que o conteúdo lido seja confiável: texto extraído da origem
(títulos, descrições, nomes) vai para os artefatos gerados como texto, e a
revisão humana dos artefatos antes de publicar continua obrigatória (ver
"O que não é garantido").

## `.env` nunca é lido

Arquivos `.env` e variantes (`.env.local`, `.env.production`, qualquer nome
começando com `.env.`) são **descartados pelo scanner antes da leitura**: o
conteúdo nem entra no processo. Não é uma promessa de "ler e não mostrar" — o
arquivo não é aberto.

Há uma segunda trava, na validação da Store IR: qualquer evidência
(`arquivo:linha`) que aponte para um arquivo `.env` **reprova a IR**, e o
gerador não roda. Mesmo que um leitor futuro tentasse citar um `.env`, a
geração pararia antes de produzir artefato.

Consequência prática: você não precisa remover o `.env` da cópia da loja antes
de analisar. E o inverso também vale: a Sto**rhe** nunca vai descobrir uma
credencial "para ajudar" — integração é detectada sem valor de segredo, como
na próxima seção.

## O que o scanner ignora e os limites dele

O scanner coleta os arquivos candidatos, ordena por relevância para migração
(rotas, controllers, models, migrations e vitrine primeiro; testes, traduções
e assets por último) e só então aplica os limites — com aviso dizendo quantos
arquivos ficaram de fora e por quê. Nada é cortado em silêncio na ordem do
filesystem.

| Regra | Detalhe |
| --- | --- |
| Pastas ignoradas | `vendor/`, `node_modules/`, `.git/`, `dist/`, `build/`, `.next/`, `.nuxt/`, `coverage/`, `storage/`, `cache/`, `__pycache__/` |
| Arquivos `.env*` | Nunca lidos (contados como ignorados por motivo `env`) |
| Lockfiles | `composer.lock`, `package-lock.json`, `yarn.lock` e `pnpm-lock.yaml` não são lidos: enormes e sem sinal novo |
| Extensões legíveis | `.php`, `.js`, `.jsx`, `.ts`, `.tsx`, `.vue`, `.json`, `.sql`, `.css`, `.scss`, `.html` (templates Angular e HTML de vitrine). O resto é ignorado por extensão — imagem, fonte, binário e arquivo de mídia não entram |
| Arquivo grande demais | Acima de **512 KB**, o arquivo é ignorado com aviso nominal (`Arquivo grande ignorado …: <caminho relativo>`) |
| Limite total | Até **6.000 arquivos** e **64 MB** de texto lido. Ao atingir, o aviso diz quantos legíveis ficaram de fora (os de menor relevância primeiro) e recomenda rodar por módulo — análise parcial é declarada, nunca disfarçada de completa |
| Pasta ilegível | Gera aviso com o caminho relativo; a análise continua no restante |

Os avisos do scanner viajam na Store IR (`source.warnings`) e aparecem no
relatório. Se a sua loja passou do limite, o relatório diz isso — trate a
análise como parcial até cobrir o restante.

## Integrações: só nome de chave e dependência, nunca valor

Integrações (pagamento, frete, ERP, e-mail, analytics…) são identificadas por
**sinais de nome**: chave de configuração (ex.: a chave `mercadopago` em
`config/services.php`, com a evidência dizendo "valor não lido"), nome de
dependência no `composer.json`/`package.json`, nome de service/classe e, nas
vitrines JS, nome de variável de ambiente referenciada no código. O **valor**
de nenhuma credencial é capturado — até porque o lugar onde ele mora, o
`.env`, nunca é aberto.

O bloco `integration` da linguagem `.rhe` segue a mesma regra: o atributo
`config` lista só nomes de chave. Ver [linguagem-rhe.md](linguagem-rhe.md).

Limite honesto: sinal de nome pode ser fraco. Na prova real, por exemplo, o
Resend apareceu pelo `config/services.php` padrão do Laravel — pode não estar
ativo na loja. Integração detectada é hipótese com evidência e confiança para
você confirmar, não fato consumado; ver [prova-real.md](prova-real.md).

## Relatório sem caminho absoluto

Relatórios e artefatos trazem o **nome do projeto** (o nome da pasta analisada)
e caminhos **relativos** nas evidências (`app/Services/FreteService.php:10`),
nunca o caminho absoluto da máquina de quem analisou. Você pode compartilhar o
relatório de paridade sem expor a estrutura de pastas do seu computador.

A exceção é o que **você** digita: mensagens de erro da CLI repetem o caminho
que você passou como argumento (ex.: `Pasta não encontrada: <caminho>`), no seu
próprio terminal. Isso não vai para relatório nem artefato.

## O dump: parseado, com limites, segredo descartado na leitura

Quando você passa `--dump arquivo.sql` (só na fatia FastStore), o leitor de
dump aplica três camadas:

### Limites de leitura

| Limite | Valor | Comportamento ao exceder |
| --- | --- | --- |
| Tamanho do dump | **64 MB** | Leitura recusada com erro explícito, antes de parsear |
| Linhas (registros) lidas | **200.000** | Leitura interrompida com erro explícito (`Dump excede o limite de … linhas; leitura interrompida por segurança`) |
| Tamanho de um valor | **100.000** caracteres | Leitura interrompida com erro explícito (`Valor no dump excede o limite de … caracteres; leitura interrompida por segurança`) |

Dump de loja grande acima desses limites precisa ser recortado (por tabela ou
período) antes da análise — o motor recusa em vez de consumir memória sem
teto. Os avisos do dump aparecem no relatório de paridade.

### Colunas sensíveis descartadas

Colunas cujo nome casa com o padrão de segredo — `senha`, `password`,
`passwd`, `pwd`, `hash`, `token`, `secret`, `api_key`/`apikey`,
`private_key`/`privatekey`, `remember` (sem diferenciar maiúsculas) — são
**descartadas na leitura**: os valores nunca entram na Store IR, no relatório
nem em artefato. O relatório lista apenas os **nomes** das colunas descartadas
(ex.: `clientes.senha`), para você saber o que ficou de fora.

Segunda trava, na validação da IR: se qualquer chave sensível
(`senha|password|passwd|hash|token|secret`) aparecer dentro do bloco de dados,
a validação reprova e o gerador não roda. Senha de cliente, portanto, **não
migra** — nem por acidente: cada cliente redefine a senha no primeiro acesso à
loja nova, e o relatório de importação diz isso explicitamente.

Limite honesto do padrão por nome: uma coluna de segredo com nome fora do
padrão (ex.: `credencial_xpto`) não é reconhecida como sensível pelo nome. Ela
só entraria na IR se também casasse com um campo mapeado de alguma entidade
(categoria, produto, SKU, cliente, cupom, pedido, item) — o mapeamento é por
lista fechada de nomes de coluna aceitos por campo, e coluna não mapeada não
vira dado na IR. Ainda assim, confira o mapeamento e os avisos antes de tratar
a IR como limpa; a revisão é sua.

### Mapeamento ambíguo vira pergunta

Tabelas e colunas são mapeadas para as entidades da IR por heurística PT/EN com
evidência (arquivo:linha do dump) e confiança. Quando duas tabelas candidatas
disputam a mesma entidade sem vencedor claro, o motor **não chuta**: gera
pergunta para humano e deixa a entidade de fora até você decidir. Dado errado
importado em silêncio é pior que dado faltando com aviso.

### Máscaras em relatório e log

E-mail, documento e telefone de cliente **entram na IR com dados** porque a
importação precisa deles — mas relatório e log nunca mostram o valor inteiro:

| Campo | Máscara | Exemplo |
| --- | --- | --- |
| E-mail | Primeira letra + `***@domínio` | `m***@exemplo.com.br` |
| Documento (CPF/CNPJ) | `***` + 2 últimos dígitos | `***44` |
| Telefone | `***` + 4 últimos dígitos | `***1234` |

É assim que clientes aparecem no relatório de paridade e no relatório de
importação (inclusive nos rótulos de item e nas mensagens de erro da
importação). A máscara protege a leitura compartilhada do relatório; ela não
torna a IR com dados um arquivo público — ver a próxima seção.

## Arquivos sensíveis × arquivos compartilháveis

Nem toda saída tem o mesmo nível de sensibilidade. A tabela é o mapa:

| Arquivo | Contém dado pessoal? | Tratamento |
| --- | --- | --- |
| Dump de origem (`*.sql`) | **Sim — tudo**, inclusive senhas hashadas da origem | Arquivo sensível máximo: acesso mínimo, nunca commitar, nunca anexar em ticket/chat, apagar cópias ao fim da migração |
| `store-ir-v1.json` **com dados** (análise com `--dump`) | **Sim**: e-mail, documento e telefone de clientes; pedidos com itens | Arquivo sensível: não commitar, não compartilhar, guardar fora do repositório. Senha/hash/token não estão nele (descartados), mas o restante basta para exigir cuidado |
| `.rhe` com bloco `data` (saída do `decompile` de IR com dados, ou `.rhe` editado com dados) | **Sim**, o mesmo conteúdo da IR com dados | Arquivo sensível, igual ao JSON. A CLI avisa ao gerar: "o .rhe inclui os dados da IR (clientes/pedidos) — trate como arquivo sensível" |
| `loja.rhe` da **análise** | **Não**: a especificação é emitida sem dados de clientes/pedidos, de propósito | É o arquivo para revisar, versionar no Git e compartilhar com o time |
| `store-ir-v1.json` **sem dados** (análise sem `--dump`) | Não: inventário de código, regras, vitrine, perguntas | Compartilhável com o time; ainda é o mapa interno da loja, trate como documento do projeto |
| `relatorio-paridade.md` / `relatorio-migracao.md` | Não: contagens, regras, clientes mascarados, nome do projeto (sem caminho absoluto) | Compartilhável para decisão; é o documento feito para circular |
| Relatório de importação | Não: totais por recurso, erros e clientes mascarados | Compartilhável como registro da execução |
| Estado da importação (`--state`) | Não: só IDs (recurso, ID de origem, ID de destino, ação, horário) e nome do transporte | Sem PII e sem credencial, mas é o mapa que evita duplicação: guarde com o projeto e não apague no meio da migração |
| Artefatos FastStore/Shopify/VTEX IO | Conteúdo da vitrine (textos, títulos, tokens) e, no preview, produtos do dump | Código/conteúdo do projeto; revisar antes de publicar, como qualquer código gerado |
| `vtex/import-plan.json` e `vtex/id-map.json` | Não: payloads-modelo com placeholders e contagens | Compartilhável; é plano em dry-run |

Regra prática: **se o arquivo nasceu de um dump ou de um `decompile`, ele é
sensível até prova em contrário.** Na dúvida, procure o bloco `data` no `.rhe`
ou o campo `data` no JSON.

## Credenciais VTEX: só ambiente, recusa sem ambiente

A importação real para a VTEX lê credenciais **exclusivamente de variáveis de
ambiente** (`VTEX_ACCOUNT`, `VTEX_APP_KEY`, `VTEX_APP_TOKEN` e, opcional,
`VTEX_WAREHOUSE_ID`):

- Sem as variáveis obrigatórias, a execução é **recusada antes de qualquer
  chamada**, com a lista do que falta e código de saída 1. Não existe modo
  "pedir a chave e guardar".
- Credencial nunca é lida de arquivo de configuração, nunca é gravada no
  estado da importação, no relatório ou em log. Nas mensagens de erro da API
  VTEX, o motor inclui método, URL, status e corpo da resposta truncado —
  **nunca os headers**, onde a chave viaja.
- O nome da conta é validado (só letras, números e hífen) antes de montar
  qualquer URL.
- Dry-run e `--mock` não pedem credencial nenhuma e não fazem rede.

Referência completa das flags e variáveis em [cli-e-api.md](cli-e-api.md).

## Estado da importação: só IDs

O arquivo de estado (`--state`) guarda, por item importado: recurso, ID de
origem, ID de destino, ação (`created`/`updated`) e horário — mais a versão, o
destino (`vtex`) e o nome do transporte. **Nenhum dado pessoal, nenhum payload,
nenhuma credencial.** É esse mapa que torna a importação idempotente e
retomável: rodar de novo atualiza pelo ID de destino em vez de duplicar, e uma
falha no meio retoma do item que faltou. A gravação é atômica (arquivo
temporário + rename) após cada item, para uma queda não corromper o estado.

## API HTTP: bind local, sem exposição pública

A API (`serve`) escuta **só em `127.0.0.1`**, sem flag para mudar o host, com
limite de corpo de 64 KB e duas rotas (`GET /health`, `POST /analyze`). Ela
não tem autenticação porque não foi feita para sair da máquina: o `POST
/analyze` recebe um **caminho local** e devolve a análise — inclusive a IR com
dados de clientes, se apontar para um dump.

**Não exponha a API publicamente** — nem por proxy, túnel ou alteração de bind
— sem antes trocar "caminho local" por upload/clone isolado em worker com
sandbox, autenticação e limites por usuário. Quem alcança a porta hoje pode
mandar analisar qualquer pasta legível pelo processo. Detalhes em
[cli-e-api.md](cli-e-api.md#aviso-de-segurança-da-api).

## O que NÃO é garantido

Segurança por desenho não é garantia de resultado. Explicitamente:

- **A heurística pode errar.** A leitura é textual e determinística, sem AST
  completo de PHP/TS: regra profunda vira intenção com evidência e pergunta,
  não lógica executável; integração por nome pode ser sinal fraco; página pode
  ficar sem URL quando a rota resolve por slug dinâmico; prefixo dinâmico
  (ex.: URL de admin vinda de configuração) não é inventado. Os casos reais
  medidos estão em [prova-real.md](prova-real.md). Evidência e confiança
  existem para você auditar — use.
- **Payload VTEX não foi validado contra conta real.** Endpoints e payloads
  foram conferidos contra a documentação oficial da VTEX, mas nenhuma conta
  real recebeu essas chamadas ainda. A primeira execução real é validação
  assistida em homologação, recurso a recurso.
- **Paridade não é prometida, é provada antes da virada.** O relatório de
  paridade é o plano de conferência, não o certificado. Contagens, preços,
  estoque, redirects, regras nos limiares e compra de teste precisam ser
  conferidos por humano em homologação — o checklist está em
  [guia-de-migracao.md](guia-de-migracao.md).
- **Artefato gerado não é código aprovado.** Seções TSX, seção Liquid, CSVs e
  conteúdo de CMS são ponto de partida revisável: layout, acessibilidade,
  ligação com dados reais e texto extraído da origem precisam de revisão antes
  de publicar.
- **A faixa de esforço não é orçamento nem prazo.** É heurística de triagem.
- **Imagem de produto/SKU, especificações, dimensões, endereço de cliente e
  promoção associada ao cupom ainda não migram** pelo importador; SKU nasce
  inativo e a ativação exige esses itens. Pedido histórico não entra no OMS
  por API documentada e o transporte recusa esse recurso. Nada disso é
  contornado em silêncio — cada item aparece como aviso.
- **A proteção do arquivo sensível depois de gerado é sua.** O motor descarta
  segredo na leitura e mascara relatório, mas quem guarda, compartilha e apaga
  dump e IR com dados é quem opera a migração.

## Boas práticas para quem opera migração com dado de cliente

1. **Não commite dump, IR com dados nem `.rhe` com bloco `data`.** Mantenha a
   pasta de saída fora do repositório ou coberta pelo `.gitignore`, e confira
   `git status` antes de qualquer commit durante a migração. O `loja.rhe` da
   análise (sem dados) é o arquivo que vai para o Git.
2. **Menor privilégio nas chaves.** Crie a app key VTEX com apenas os papéis
   dos módulos usados (catálogo, preços, logística, Master Data, promoções),
   na conta de homologação primeiro. Guarde a chave só no ambiente da máquina
   que executa — nunca em arquivo, chat, ticket ou print. O token aparece uma
   vez na criação; trate-o como senha.
3. **Homologação antes de produção, sempre.** Dry-run, execução em conta de
   homologação (ou subconta QA isolada) conferindo recurso a recurso,
   reconciliação origem × destino e compra de teste — só depois a virada. O
   fluxo completo está em [guia-de-migracao.md](guia-de-migracao.md).
4. **Trabalhe com cópia mínima.** Analise uma cópia do código sem segredos
   desnecessários e um dump recortado ao necessário (a análise nem lê `.env`,
   mas cópia mínima reduz a superfície de qualquer erro humano ao redor).
5. **Responda às perguntas antes de importar.** Pergunta aberta é decisão que
   o motor se recusou a chutar; importar com pergunta de mapeamento ou regra
   em aberto é transformar incerteza em dado errado no destino.
6. **Guarde o estado da importação** junto do registro da migração (ele só tem
   IDs) e não o apague entre execuções: é ele que impede duplicação na
   retomada. Um estado por destino — não misture mock, homologação e produção
   no mesmo arquivo (o motor recusa misturar transportes, mas homologação e
   produção usam o mesmo transporte HTTP: separe os arquivos você).
7. **Apague as cópias sensíveis ao fim.** Dump, IR com dados e `.rhe` com
   dados têm prazo de vida: o da migração e da reconciliação. Depois, apague
   das máquinas e backups temporários conforme a política do cliente.
8. **Comunique o cliente sobre senhas.** Senha não migra por desenho: planeje
   a comunicação de redefinição no primeiro acesso junto com a virada, não
   depois dela.
9. **Base legal e minimização (LGPD).** Migrar clientes e pedidos é tratamento
   de dado pessoal: confirme a base legal com o controlador (a loja), migre só
   o necessário e registre o que foi migrado, para onde e quando — o relatório
   de importação e o estado servem como parte desse registro.

## Veja também

- [cli-e-api.md](cli-e-api.md) — comandos, variáveis de ambiente e o aviso da API
- [guia-de-migracao.md](guia-de-migracao.md) — onde cada cuidado entra no fluxo
- [store-ir.md](store-ir.md) — validação da IR, evidência e confiança
- [leitores.md](leitores.md) — como cada origem é lida, inclusive o dump
- [prova-real.md](prova-real.md) — acertos, perdas e invenções corrigidas em código real
- [perguntas-frequentes.md](perguntas-frequentes.md) — respostas curtas, inclusive sobre dados e senhas
- [README.md](README.md) — índice da documentação
