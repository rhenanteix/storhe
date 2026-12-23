# Perguntas frequentes sobre a Sto**rhe**

Respostas diretas e honestas sobre o que a Sto**rhe** é, o que ela faz hoje e
o que ela não promete. Cada resposta aponta para o documento que detalha o
assunto. Se a sua pergunta é "como começo", vá para
[primeiros-passos.md](primeiros-passos.md); se é "como migro de verdade",
[guia-de-migracao.md](guia-de-migracao.md).

## O que é a Sto**rhe**?

Um **motor de migração de ecommerce**. Ela lê uma loja sob medida inteira —
código, regras de negócio, vitrine, integrações, URLs e, com o dump do banco,
os dados reais — entende o que cada parte faz, classifica cada item pelo
destino que ele merece (nativo da plataforma, migrar como dado, gerar
tema/seção, gerar app, reescrever com decisão humana, descartar) e gera a
migração: modelo intermediário validado (a Store IR), vitrine gerada,
redirects 301, plano de importação executável e relatório de paridade.

O desenho é o de um compilador: leitores de origem traduzem a loja **para** a
Store IR; geradores de destino geram **a partir** dela. Detalhes em
[arquitetura.md](arquitetura.md) e [store-ir.md](store-ir.md).

## É um CMS? É uma plataforma de loja?

Não. A Sto**rhe** não hospeda loja, não tem checkout, não gerencia catálogo
no dia a dia. Ela migra a sua loja **para** uma plataforma madura (VTEX/
FastStore, Shopify) e sai de cena: quem opera a loja depois é a plataforma de
destino, com os recursos dela. Por isso checkout, carrinho e admin próprios da
origem são classificados como **descartar** — o destino já tem os dele, e
migrá-los seria carregar o problema que motivou a migração.

## Ela traduz o código linha a linha?

Não, e de propósito. Template Blade não vira React linha a linha — isso gera
código feio e frágil. O leitor extrai a **especificação da experiência**
(páginas, seções classificadas, conteúdo, interações, tokens visuais, SEO) e
o gerador constrói a vitrine nova do jeito do destino. O mesmo vale para
regras: um service de frete em PHP não é traduzido para outro service; ele
vira **intenção estruturada** ("frete grátis a partir de R$ 299", com evidência
`arquivo:linha` e confiança) e o destino recria essa intenção como promoção
nativa, configuração de logística ou app — conforme o caso, com decisão humana
onde houver ambiguidade.

## Ela promete zero erro na migração?

Não. Migração boa não promete zero erro; ela **prova paridade antes de virar a
chave**. O que a Sto**rhe** entrega para isso:

- cada conclusão com **evidência** (`arquivo:linha`) e **confiança**, para
  auditar;
- incerteza virando **pergunta para humano**, nunca chute silencioso;
- Store IR **validada automaticamente** antes de qualquer artefato nascer
  (seção órfã, regra sem evidência ou confiança baixa sem pergunta reprovam a
  geração);
- importação **idempotente e retomável** (rodar de novo atualiza, não duplica;
  falha no meio retoma de onde parou);
- **relatório de paridade**: o checklist do que conferir — contagens, somas,
  replay de pedidos históricos centavo a centavo, redirects, vitrine, regras
  nos limiares, compra de teste.

A conferência em homologação continua sendo trabalho humano. O fluxo completo
está em [guia-de-migracao.md](guia-de-migracao.md).

## Quais origens ela lê hoje? E quais são só desenho?

Lê hoje, com leitor construído e testado:

| Dimensão | Origens lidas hoje |
| --- | --- |
| Backend / regras | Laravel/PHP (rotas, models, migrations, regras como intenção, integrações) |
| Frontend / vitrine | Blade, React/Next (app e pages router, React Router), Vue/Nuxt (pages, SFCs, vue-router), Angular (rotas, componentes, serviços) |
| Dados | Dump MySQL (`CREATE TABLE` + `INSERT` parseados, nunca executados) |

Só **desenho de arquitetura**, ainda não construído: outros backends
(WooCommerce/Magento, Symfony, Django, Rails, Spring, .NET, Go…), outras
vitrines (Twig, ERB, Svelte…), outros bancos (PostgreSQL, MongoDB, SQL
Server…) e o worker PHP com AST. A arquitetura prevê esses leitores entrando
pelo mesmo contrato, sem mudar o meio — mas desenho não é recurso disponível,
e nenhum prazo é prometido aqui. O estado honesto de cada peça está em
[arquitetura.md](arquitetura.md) e o funcionamento dos leitores atuais em
[leitores.md](leitores.md).

A leitura atual é **heurística textual determinística em TypeScript, sem AST
completo**: regra profunda vira intenção com evidência e pergunta, não lógica
executável. É o limite declarado, medido em código real em
[prova-real.md](prova-real.md).

## Quais destinos ela gera hoje? E quais não?

Gera hoje:

| Destino | O que sai |
| --- | --- |
| **FastStore (VTEX)** | Páginas e seções React/TSX, tema com tokens extraídos, conteúdo para Headless CMS, redirects 301 (JSON e CSV), preview que compila e renderiza com produtos do dump, plano de importação VTEX e mapa de IDs |
| **Importador VTEX executável** | Importação em ordem de dependência (categorias → marca → produtos → SKUs → preços → estoque → clientes → cupons → pedidos), dry-run por padrão, idempotente e retomável, com transporte mock para teste e HTTP real com credenciais só de ambiente |
| **Shopify** | Artefatos de partida: CSV de produtos-template, CSV de redirects, seção Liquid e mapa de migração, mais plano e relatório classificados |
| **VTEX IO** | Artefatos de partida: mapeamento de catálogo, redirects JSON, `manifest.json` e `interfaces.json` do app, mais plano e relatório |

Não gera hoje: importador executável para Shopify (são artefatos para importar
pelos caminhos da plataforma), geradores para outros destinos (WooCommerce
como destino, por exemplo, é desenho), nem publicação automática da vitrine
na conta. E um limite importante do importador VTEX: endpoints e payloads
foram conferidos contra a documentação oficial da VTEX, mas **ainda não
validados contra uma conta VTEX real** — a primeira execução real é validação
assistida em homologação. Detalhes em
[geradores-e-importador.md](geradores-e-importador.md).

## Preciso de conta VTEX para analisar a loja?

Não. Análise, geração de artefatos, dry-run da importação e execução contra o
mock funcionam sem conta, sem credencial e sem rede — é assim que as demos do
repositório rodam. Conta VTEX (de homologação primeiro) só entra na
**importação real**, com credenciais exclusivamente por variáveis de ambiente
(`VTEX_ACCOUNT`, `VTEX_APP_KEY`, `VTEX_APP_TOKEN`); sem elas, a execução é
recusada antes de qualquer chamada. Ver [cli-e-api.md](cli-e-api.md).

## E para importar de verdade, o que eu preciso?

Uma Store IR com dados (análise FastStore com `--dump`), uma conta VTEX —
homologação ou subconta QA isolada para a primeira execução —, app key/token
com os papéis mínimos dos módulos usados, o warehouse de estoque confirmado na
conta e as decisões sobre os avisos conhecidos (imagem de SKU, promoção do
cupom, histórico de pedidos, marcas reais). O passo a passo, com checklist, é
a Fase 7 do [guia de migração](guia-de-migracao.md); o checklist exato de
homologação está em [prova-real.md](prova-real.md).

## O que acontece com checkout, carrinho e admin próprios?

São **descartados, com motivo registrado**. A plataforma de destino já tem
checkout, carrinho e admin maduros; migrar os próprios seria manter justamente
a parte frágil que costuma motivar a saída da plataforma sob medida. No
relatório eles aparecem classificados como descartar, para a decisão ficar
explícita e auditável — não somem em silêncio. O que atravessa é o
comportamento que importa: regras de desconto/frete/pagamento como intenção,
catálogo, clientes, cupons, conteúdo, URLs e a cara da vitrine.

## Para onde vão os dados dos meus clientes? A senha migra?

Os dados ficam **na sua máquina**, nos arquivos que você gera. A análise é
local, sem envio para serviço nenhum; a API HTTP escuta só em `127.0.0.1`. O
dump é parseado, nunca executado, e colunas de senha/hash/token/secret são
**descartadas na leitura** — os valores nunca entram na Store IR, no relatório
nem em artefato, e a validação da IR reprova se alguma chave sensível aparecer
nos dados.

Portanto: **senha não migra**, nem por acidente. Cada cliente redefine a senha
no primeiro acesso à loja nova — planeje essa comunicação junto com a virada.

E-mail, documento e telefone entram na IR com dados porque a importação
precisa deles; por isso `store-ir-v1.json` com dados e `.rhe` com bloco `data`
são **arquivos sensíveis** (não commitar, não compartilhar), enquanto
relatórios mostram clientes só mascarados e o `loja.rhe` da análise não tem
dados. O mapa completo está em
[seguranca-e-privacidade.md](seguranca-e-privacidade.md).

## Pedido histórico migra?

Não para dentro do OMS VTEX: não há endpoint documentado de importação de
pedido histórico (a integração de pedidos da VTEX é VTEX → ERP). O transporte
HTTP do importador **recusa esse recurso com erro explícito**, por último na
ordem, em vez de chamar endpoint inventado e fingir migração. O payload do
pedido continua existindo no dry-run e no mock, e o histórico na IR serve para
**replay e reconciliação** (recalcular desconto/frete/total contra as regras
recriadas, centavo a centavo). Onde o histórico vai morar para consulta —
app próprio na conta, sistema de atendimento, arquivo — é decisão de projeto
com o cliente, registrada antes da virada. Ver
[guia-de-migracao.md](guia-de-migracao.md) e [prova-real.md](prova-real.md).

## Imagem de produto migra?

Ainda não pelo importador. O campo de imagem é lido do dump quando existe, mas
re-hospedar arquivos e associar imagem ao SKU — junto com especificações e
dimensões — é trabalho humano/agência na migração. Consequência direta: o SKU
**nasce inativo** na VTEX (criar SKU ativo retorna erro; a criação usa
`ActivateIfPossible`) e a ativação real exige imagem, especificações e
dimensões. Planeje a frente de imagens como parte do projeto, não como detalhe
pós-virada. O mesmo vale para endereço de cliente e para a promoção associada
ao cupom: o cupom migra, o desconto dele precisa da promoção criada no
destino.

## A linguagem `.rhe` é uma linguagem de programação geral?

Não. A `.rhe` é uma **linguagem declarativa de domínio**: ela descreve a loja
(regras, páginas, seções, tokens, integrações, redirects, perguntas e, quando
necessário, os dados) do jeito que Terraform descreve infraestrutura ou o
schema do Prisma descreve um banco. Ela compila para a Store IR JSON com
checagem de tipos nas condições e erros em português com linha e coluna; e
qualquer IR descompila de volta para `.rhe` canônico, com ida e volta idêntica
provada por teste.

## Por que sem loops e sem funções?

Por desenho, não por falta. Uma loja se **descreve**; quem executa é o motor.
Sem loops, funções nem lógica arbitrária, tudo na especificação é analisável
estaticamente: dá para validar a IR inteira, provar a ida e volta, comparar
duas versões da loja num diff legível e saber exatamente o que vai ser gerado
antes de gerar. Condição que a linguagem não expressa como comparação tipada
(tabela de frete por CEP e peso, por exemplo) usa a forma nomeada
`condition-type`/`effect-type` com descrição humana ao lado — sobrevive à ida
e volta sem virar chute. Referência completa em
[linguagem-rhe.md](linguagem-rhe.md) e exemplo comentado em
[`examples/mini-loja.rhe`](../examples/mini-loja.rhe).

## O que é confiança, evidência e pergunta?

São o contrato de honestidade do motor, presente em cada item da Store IR:

- **Evidência**: o `arquivo:linha` de onde a conclusão saiu, com um detalhe
  curto. Discordou de uma classificação? Abra a evidência e veja o sinal que o
  leitor viu.
- **Confiança**: número de 0 a 1 do quanto o sinal sustenta aquela leitura.
  Não é probabilidade calibrada nem nota da loja. Regra abaixo de 0,6 exige
  pergunta para humano, senão a validação reprova a IR e o gerador não roda.
- **Pergunta**: a incerteza transformada em decisão humana explícita, com
  tópico, texto, motivo, confiança e evidência. Service desconhecido,
  mapeamento de dump ambíguo e regra fraca viram pergunta em vez de chute.

Na loja de exemplo: 6 páginas, 23 seções, 7 regras e **1 pergunta**. No
Bagisto real: 491 seções e 19 perguntas. Pergunta é exceção sinalizada, não o
caminho normal — e pergunta sem resposta bloqueia a virada responsável, não a
geração dos artefatos. Detalhes em [store-ir.md](store-ir.md).

## Funciona em loja grande?

O motor já foi rodado sobre código real de terceiros, sem executar nada dele
(`npm run prova-real`, relatório em [prova-real.md](prova-real.md)):

- **Bagisto** (Laravel modular, loja completa): 4.462 arquivos no clone,
  3.644 lidos em ~1,1 s, **530 rotas, 259 models, 152 tabelas, 193 páginas,
  491 seções**, regras reais de promoção/cupom/frete/pagamento detectadas com
  evidência, 19 perguntas para humano e IR válida, com 82 artefatos FastStore
  gerados.
- **vercel/commerce** (Next.js headless): as 5 páginas reais, 76 seções, 3
  perguntas e a integração Shopify Storefront API da origem detectada.

As perdas também estão registradas: PDP/PLP por slug sem URL própria, prefixo
de admin dinâmico sem valor inventado, regra profunda como intenção. E os
limites do scanner são declarados: até 6.000 arquivos e 64 MB de texto, com
aviso do que ficou de fora — loja acima disso se analisa por módulo. Dump:
até 64 MB e 200 mil registros por leitura, com recorte para loja maior.

## É open source? Qual a licença?

Sim: **MIT** — © 2026 Rhenan Silverio Teixeira. Use, copie, modifique e
construa em cima, mantendo o aviso de copyright. O texto está no arquivo
`LICENSE` da raiz do repositório.

## Preciso de PHP instalado para analisar uma loja Laravel?

Não. Os leitores de Laravel e Blade são heurística textual determinística em
TypeScript rodando sobre Node 20+; nenhum código PHP é executado e nenhum
worker PHP existe hoje (o contrato de leitor prevê esse encaixe como desenho,
não como recurso atual). Você precisa só do código da loja — e do dump MySQL,
se quiser os dados. O mesmo vale para as outras origens: analisar React, Vue
ou Angular não exige instalar nem buildar o projeto analisado.

## A API pode ficar pública?

Não do jeito que ela é hoje. A API (`serve`) escuta só em `127.0.0.1`, sem
autenticação, e o `POST /analyze` recebe um **caminho local** e devolve a
análise — inclusive IR com dados de clientes, se apontar para um dump. Quem
alcança a porta pode mandar analisar qualquer pasta legível pelo processo.
Expor publicamente exige antes trocar "caminho local" por upload/clone isolado
em worker com sandbox, autenticação e limites por usuário. Hoje, o uso correto
é local, na máquina de quem opera a migração. Ver
[cli-e-api.md](cli-e-api.md) e
[seguranca-e-privacidade.md](seguranca-e-privacidade.md).

## Quanto custa? Quanto tempo leva uma migração?

A Sto**rhe** é open source (MIT): o motor não custa licença. O custo da
migração é o trabalho humano ao redor dela — revisão do diagnóstico, respostas
às perguntas, acabamento da vitrine, imagens, promoções, integrações,
homologação, reconciliação e virada — e isso depende da loja.

O relatório dos destinos Shopify/VTEX traz uma faixa de **esforço estimado em
horas**, somando estimativas por item classificado (na loja de exemplo,
109–469h). Ela é **heurística determinística de triagem, não orçamento nem
prazo**: serve para ordenar a conversa e dimensionar a revisão, fora
importação de dados em massa e homologação. Orçamento de verdade sai depois da
revisão humana do diagnóstico e da especificação — Fases 3 a 5 do
[guia de migração](guia-de-migracao.md).

## O código da minha loja é executado em algum momento? E o `.env`?

Não e não. O código é lido como texto, nunca executado, buildado ou instalado;
o dump é parseado, nunca executado contra banco nenhum; e arquivos `.env` e
variantes são descartados pelo scanner **antes** da leitura — o conteúdo nem
entra no processo. Integrações são detectadas por nome de chave de
configuração e dependência, sem capturar valor de credencial. Se alguma
evidência apontasse para um `.env`, a validação da IR reprovaria e o gerador
não rodaria. Detalhes e limites em
[seguranca-e-privacidade.md](seguranca-e-privacidade.md).

## Veja também

- [primeiros-passos.md](primeiros-passos.md) — instalação, demos e primeira análise
- [guia-de-migracao.md](guia-de-migracao.md) — o fluxo ponta a ponta com checklist
- [arquitetura.md](arquitetura.md) — o desenho do motor e o estado de cada peça
- [store-ir.md](store-ir.md) — o modelo intermediário, evidência e validação
- [linguagem-rhe.md](linguagem-rhe.md) — a Store IR legível e editável
- [leitores.md](leitores.md) — como cada origem é lida
- [geradores-e-importador.md](geradores-e-importador.md) — destinos e importador
- [cli-e-api.md](cli-e-api.md) — comandos, flags e API local
- [seguranca-e-privacidade.md](seguranca-e-privacidade.md) — garantias e arquivos sensíveis
- [prova-real.md](prova-real.md) — o motor em código real de terceiros
- [README.md](README.md) — índice da documentação
