# Guia de migração com a Sto**rhe**

O fluxo real, ponta a ponta, de uma migração assistida: da preparação à virada
e ao rollback, em 10 fases com checklist por fase. Cada fase diz o que o motor
faz, o que é trabalho humano ou de agência, qual é o critério de pronto para
avançar e onde parar se algo não fechar.

A Sto**rhe** não promete zero erro nem migração automática sem revisão. O que
ela faz é trocar o escuro por evidência: inventaria a loja inteira com
`arquivo:linha` e confiança, classifica cada item pelo destino que ele merece,
gera vitrine, redirects e plano de importação, executa a importação de forma
idempotente e retomável, e entrega o relatório de paridade — o plano de
conferência **antes** da virada. Migração boa prova paridade antes de virar a
chave; este guia é essa prova, fase a fase.

Se você ainda não rodou o motor, comece por
[primeiros-passos.md](primeiros-passos.md). A referência de comandos está em
[cli-e-api.md](cli-e-api.md) e as regras de dado sensível em
[seguranca-e-privacidade.md](seguranca-e-privacidade.md) — elas valem em todas
as fases abaixo.

## Papéis: humano × motor

| Responsabilidade | Motor (Sto**rhe**) | Humano / agência |
| --- | --- | --- |
| Inventário da loja | Lê código e dump, classifica, aponta evidência e confiança | Confere o inventário contra o que conhece da loja |
| Incerteza | Vira pergunta explícita, nunca chute silencioso | Responde às perguntas; decide o destino de cada item ambíguo |
| Especificação da loja | Emite o `loja.rhe` sem dados, compila com checagem de tipos | Revisa e edita regras, páginas, tokens e redirects |
| Vitrine de destino | Gera páginas/seções TSX, tokens, conteúdo de CMS e redirects | Revisa layout, acessibilidade, conteúdo e SEO; integra ao starter/conta |
| Dados | Mapeia o dump, descarta senha/hash/token, monta o plano | Confere mapeamento e contagens; decide recortes do dump |
| Importação | Executa em ordem de dependência, idempotente e retomável, com relatório | Fornece credenciais de ambiente, confere recurso a recurso em homologação |
| Regras de negócio | Detecta como intenção e sugere o destino (promoção nativa, app…) | Recria e testa cada regra no destino, nos limiares |
| Integrações | Detecta por nome de chave/dependência | Reconecta gateway, frete, ERP e analytics com as credenciais do cliente |
| Paridade | Entrega o checklist e os números de origem | Executa a conferência: contagens, somas, replay, screenshots, compra de teste |
| Virada | — | Delta sync final, janela, DNS, comunicação e rollback são operação humana |

Onde a tabela diz humano, é humano: o motor não substitui a decisão, a conta
de homologação nem a conferência. Onde diz motor, o resultado vem com
evidência para você auditar.

## Fase 1 — Preparar

**Objetivo:** ter em mãos código, dados e destino, sem segredo circulando.

- [ ] Acesso ao **código completo** da loja de origem (backend e vitrine).
      Cópia mínima basta: `vendor/`/`node_modules/` são ignorados pelo
      scanner e `.env` nunca é lido — mas não inclua segredo que não precisa
      viajar.
- [ ] **Dump MySQL** da loja exportado (se a migração inclui dados), guardado
      como arquivo sensível: fora de repositório, acesso mínimo. Limites do
      leitor: dump até 64 MB e 200 mil registros por leitura — loja maior pede
      recorte por tabela/período, decidido aqui.
- [ ] **Conta de destino e homologação definidas.** Para VTEX: conta de
      homologação ou subconta QA isolada (não misturar com produção), app
      key/token criados com os papéis mínimos dos módulos usados, warehouse de
      estoque confirmado na conta (o ID real vai em `VTEX_WAREHOUSE_ID`; o
      padrão `1_1` é para confirmar, não para confiar). Sem conta de
      homologação, a importação real não tem onde ser validada — pare aqui e
      resolva o acesso antes de prometer prazo.
- [ ] **Pasta de saída segura** para os artefatos, fora do git ou ignorada por
      ele, porque a IR com dados não pode ser commitada.
- [ ] Node.js 20+ na máquina que vai operar; `npm install` feito;
      `npm run typecheck` e `npm test` verdes (53/53).
- [ ] **Decisões registradas com o cliente**: escopo (catálogo? clientes?
      histórico de pedidos?), o que acontece com o histórico (ver Fase 7),
      comunicação de redefinição de senha (senha não migra), janela de
      virada pretendida e quem aprova cada fase.

**Pronto quando:** código, dump (ou decisão de migrar sem dados), homologação
acessível e pasta de saída segura existem. **Pare se:** não há homologação ou
o dump não pode ser tratado como arquivo sensível — o resto do guia depende
disso.

## Fase 2 — Analisar

**Objetivo:** o diagnóstico completo da loja, com evidência.

```bash
npm run cli -- analyze /caminho/da/loja \
  --target faststore \
  --dump /caminho/seguro/dump.sql \
  --out /caminho/seguro/saida-faststore
```

- [ ] Resumo do terminal conferido: páginas, seções, regras, rotas, models,
      tabelas, artefatos, perguntas e contagens do dump fazem sentido para o
      tamanho da loja? Número estranho (zero páginas, zero regras numa loja
      cheia de promoção) é investigação, não detalhe.
- [ ] Avisos do scanner lidos (`source.warnings` na IR e no relatório): se o
      limite de 6.000 arquivos / 64 MB cortou arquivos, a análise é parcial —
      rode por módulo para cobrir o restante antes de seguir.
- [ ] Avisos do dump lidos: colunas sensíveis descartadas (só os nomes),
      tabelas não mapeadas, limites atingidos.
- [ ] Para destino Shopify ou VTEX IO, rodar também o `--target`
      correspondente e guardar plano e relatório — lembrando que `--dump` só
      alimenta a fatia FastStore e que a faixa de esforço é heurística de
      triagem, não orçamento.

**Pronto quando:** a IR saiu válida (`IR store-ir/v1 válida` no resumo) e os
avisos foram lidos e entendidos. **Pare se:** a IR foi reprovada na validação
— o erro lista o motivo; corrija a origem da leitura (ou registre o caso)
antes de gerar qualquer artefato à mão por cima.

## Fase 3 — Revisar o diagnóstico e responder às perguntas

**Objetivo:** nenhuma decisão importante fica implícita.

Abra o `relatorio-paridade.md` e o `loja.rhe` lado a lado:

- [ ] **Regras**: cada regra detectada confere com a loja real (limiar,
      percentual, condição)? Confiança baixa ou regra que você sabe que existe
      e não apareceu = investigação na evidência `arquivo:linha`.
- [ ] **Integrações**: cada uma detectada está ativa de verdade? Sinal por
      nome pode ser fraco (config padrão de framework, por exemplo). E o
      inverso: integração que a loja usa e não foi detectada entra na lista
      manual de reconexão.
- [ ] **Páginas e seções**: classificações fazem sentido (nativo, seção
      gerada, componente customizado, conteúdo, descartar)? Checkout, carrinho
      e admin próprios são descartados por desenho — o destino tem os dele.
      Componente customizado listado é trabalho de construção no destino,
      orçado como tal.
- [ ] **Perguntas respondidas uma a uma.** Pergunta aberta é decisão que o
      motor se recusou a chutar: service desconhecido, mapeamento de dump
      ambíguo, regra de confiança baixa. A resposta se registra editando o
      `loja.rhe` (Fase 4) ou como decisão documentada do projeto.
- [ ] **Dados**: contagens do dump batem com o banco (categorias, produtos,
      SKUs, clientes, pedidos, cupons)? Tabela que devia mapear e ficou de
      fora por ambiguidade foi decidida?

**Pronto quando:** não há pergunta sem resposta nem regra/integração
desconhecida sem dono. **Pare se:** sobrou pergunta de mapeamento de dados ou
de regra que afeta preço — importar por cima dela transforma incerteza em dado
errado no destino.

## Fase 4 — Revisar/editar o `loja.rhe` e recompilar

**Objetivo:** a especificação da loja vira a fonte revisada da verdade.

```bash
npm run cli -- check /caminho/seguro/saida-faststore/loja.rhe
# edite: regras, classificações, tokens, redirects, perguntas respondidas…
npm run cli -- compile /caminho/seguro/saida-faststore/loja.rhe --out store-ir-compilada.json
```

- [ ] Regras corrigidas no `when`/`then` (limiar, percentual, efeito), com a
      evidência mantida ou atualizada.
- [ ] Redirects específicos declarados no `.rhe` — redirect declarado vence a
      heurística do gerador, é o jeito certo de corrigir URL a URL.
- [ ] Tokens visuais conferidos com a identidade da loja.
- [ ] `check` verde depois de cada edição (erro sai com linha:coluna) e
      `compile` gerando IR válida.
- [ ] `loja.rhe` versionado no Git do projeto de migração — ele não tem dados
      de clientes, foi feito para isso. (O `.rhe` de `decompile` com bloco
      `data`, não: esse é sensível.)

**Pronto quando:** a especificação revisada compila e está versionada.
**Pare se:** a correção que você precisa não cabe na linguagem (condição fora
dos campos tipados) — use a forma nomeada `condition-type`/`effect-type` com
descrição humana, como em [linguagem-rhe.md](linguagem-rhe.md), em vez de
forçar uma regra errada.

## Fase 5 — Gerar artefatos e conferir vitrine e redirects

**Objetivo:** a vitrine nova como ponto de partida revisado, não como surpresa.

A análise da Fase 2 já gerou os artefatos; se você editou a especificação na
Fase 4, gere a partir da IR recompilada pelo caminho do seu projeto e confira
de novo. Anatomia completa em
[primeiros-passos.md](primeiros-passos.md#anatomia-da-saída-faststore).

- [ ] **Páginas e seções TSX** revisadas: conteúdo real presente, classificação
      e evidência no cabeçalho de cada seção, props ligadas aos dados reais.
      Seção gerada é ponto de partida — layout final, acessibilidade e
      acabamento são trabalho de front no destino.
- [ ] **Preview compila**: `npm run verify:faststore` verde sobre a saída.
      Compilar isolado não prova integração com o starter FastStore oficial
      nem com a conta — essa prova é a homologação (Fases 7–9).
- [ ] **Tokens** aplicados e conferidos visualmente contra a loja atual.
- [ ] **Conteúdo de CMS** (`faststore/cms/content.json`) revisado antes de
      importar/publicar no Headless CMS — nada foi publicado pelo motor.
- [ ] **Redirects conferidos slug a slug** (`faststore/redirects.json`/`.csv`):
      a heurística mapeia padrão de URL da origem para o padrão VTEX; página
      sem URL detectada (PDP/PLP resolvida por slug dinâmico, por exemplo)
      **não ganha redirect inventado** — a lista de slugs reais vem do banco
      e o redirect correspondente é completado por humano. Title/meta das
      páginas preservados na especificação (bloco de SEO da IR).

**Pronto quando:** vitrine gerada revisada, preview compilando e redirects
conferidos contra a lista real de URLs. **Pare se:** URL que ranqueia não tem
redirect correspondente — SEO perdido na virada não se recupera com desculpa.

## Fase 6 — Dry-run da importação e conferência do plano

**Objetivo:** saber exatamente o que seria importado, antes de importar.

```bash
npm run cli -- import --target vtex \
  --ir /caminho/seguro/saida-faststore/store-ir-v1.json \
  --report /caminho/seguro/relatorio-importacao-dry-run.md
```

- [ ] Totais por recurso conferidos contra as contagens de origem:
      categorias, marca (1, com o nome da loja), produtos, SKUs, preços,
      estoque, clientes, cupons, pedidos.
- [ ] **Avisos lidos um a um** — eles são o contrato honesto da importação:
      payloads ainda não validados contra conta real; marca criada com o nome
      da loja para revisar; cupom sem promoção associada não concede desconto;
      SKU nasce inativo (ativação exige imagem, especificações e dimensões,
      que o importador ainda não sobe); pedido histórico recusado pelo
      transporte HTTP.
- [ ] Plano de importação (`vtex/import-plan.json`) e mapa de IDs conferidos.
- [ ] Decisão sobre cada aviso registrada: quem cria as promoções dos cupons,
      quem sobe imagens/especificações/dimensões, o que fazer com o histórico
      de pedidos, como as marcas reais serão associadas.

**Pronto quando:** o plano bate com a origem e cada aviso tem dono e decisão.
**Pare se:** contagem do plano diverge da origem sem explicação — é mapeamento
para corrigir na Fase 3, não para "ver na importação".

## Fase 7 — Executar em homologação, recurso a recurso

**Objetivo:** a primeira execução real como validação assistida.

> Os endpoints e payloads foram conferidos contra a documentação oficial da
> VTEX, mas ainda não validados contra conta real. Trate esta fase como a
> validação: conta de homologação, conferência recurso a recurso, sem pressa
> de "rodar tudo e ver".

```bash
VTEX_ACCOUNT=<conta-homologacao> VTEX_APP_KEY=... VTEX_APP_TOKEN=... VTEX_WAREHOUSE_ID=<id-real> \
  npm run cli -- import --target vtex \
    --ir /caminho/seguro/saida-faststore/store-ir-v1.json \
    --state /caminho/seguro/estado-homologacao.json \
    --report /caminho/seguro/relatorio-importacao-homologacao.md \
    --execute
```

- [ ] Credenciais só no ambiente da máquina que executa; chave com papéis
      mínimos; warehouse confirmado na conta.
- [ ] Arquivo de estado **exclusivo desta homologação** (não reutilizar estado
      de mock nem de produção; o motor recusa misturar transportes, mas
      homologação e produção são o mesmo transporte HTTP — a separação é sua).
- [ ] Execução acompanhada na ordem de dependência, conferindo na conta:
      categorias → marca → produtos → SKUs → preços → estoque → clientes →
      cupons. Divergência em um recurso se corrige antes de confiar no
      restante; rodar de novo com o mesmo estado atualiza sem duplicar, e uma
      falha retoma do item que faltou (status `interrompido`, exit code 1).
- [ ] **Recusas conhecidas, esperadas e registradas:**
      - **Pedido histórico**: o transporte HTTP recusa (sem endpoint
        documentado de importação no OMS). O restante já entrou; o histórico
        fica para replay/reconciliação (Fase 8) ou app próprio na conta,
        decidido com o cliente. Não é erro a contornar inventando endpoint.
      - **SKU inativo**: nasce `IsActive: false` com `ActivateIfPossible`;
        ativação real exige imagem associada, especificações e dimensões —
        trabalho humano/agência nesta fase.
      - **Cupom sem desconto**: o cupom entra com `utmSource` determinístico
        (`storhe-<codigo>`); a promoção com o mesmo `utmSource` e o desconto
        da origem precisa ser criada (humano) para o cupom valer.
      - **Marca genérica**: criada com o nome da loja; associar as marcas
        reais aos produtos é revisão humana.
      - **Endereço de cliente**: ainda não migra (entidade separada); decidir
        com o cliente como tratar.
- [ ] Relatório de importação guardado como registro da execução.

**Pronto quando:** todos os recursos conferidos na conta de homologação e cada
recusa conhecida tem tratamento decidido. **Pare se:** um recurso entra errado
(preço, categoria, cliente) — corrija a causa (mapeamento, especificação ou
payload) e reexecute com o mesmo estado; não corrija só na mão dentro da conta
sem registrar, ou a produção herdará o erro.

## Fase 8 — Reconciliar origem × destino

**Objetivo:** paridade provada em número, não em impressão.

- [ ] **Contagens** por recurso: categorias, produtos, SKUs, clientes, cupons
      — origem × homologação, diferença explicada item a item.
- [ ] **Preço**: amostra ampla + extremos (mais barato, mais caro, promocional)
      conferidos centavo a centavo; preço base e de lista no lugar certo.
- [ ] **Estoque**: total e amostra por SKU no warehouse certo.
- [ ] **Clientes**: amostra conferida (nome, e-mail, documento) com máscara
      nos registros compartilhados; senha não migrou — comunicação de
      redefinição pronta.
- [ ] **Replay de pedidos históricos**: recalcular pedidos reais da origem
      (desconto, frete, total) contra as regras recriadas no destino,
      centavo a centavo, incluindo os limiares — logo abaixo e logo acima de
      cada valor de regra (frete grátis, desconto por faixa). Divergência é
      regra para corrigir, não arredondamento para aceitar.
- [ ] **URLs/SEO**: cada redirect 301 testado; title/meta preservados nas
      páginas principais.
- [ ] **Vitrine**: screenshot origem × destino (desktop e mobile), busca,
      filtros, PDP e páginas institucionais conferidas.

**Pronto quando:** contagens e somas fecham, replay fecha e divergências têm
correção ou aceite registrado do cliente. **Pare se:** replay diverge em
preço/desconto/frete — virar assim é vender com regra errada.

## Fase 9 — Compra de teste

**Objetivo:** a loja nova vende de ponta a ponta em homologação.

- [ ] Compra completa com produto migrado (SKU ativado, com imagem e preço),
      do carrinho à confirmação, nos meios de pagamento configurados.
- [ ] Cupom migrado aplicado **com a promoção associada** concedendo o desconto
      certo; regra de frete/desconto testada nos limiares.
- [ ] Frete calculado para CEPs reais de teste; prazo e valor coerentes com a
      operação.
- [ ] E-mails transacionais, analytics/pixels e integrações (ERP, antifraude)
      disparando para os destinos de teste certos.
- [ ] Conta de cliente migrado: redefinição de senha no primeiro acesso
      funcionando e comunicada.
- [ ] Limpeza do que foi criado só para teste, ou registro do que fica.

**Pronto quando:** a compra de teste fecha sem intervenção manual escondida.
**Pare se:** qualquer etapa exige "ajuste na mão" não documentado — documente
ou automatize antes da virada, porque na virada ele volta.

## Fase 10 — Virada e rollback

**Objetivo:** trocar a chave com janela, delta e caminho de volta. Esta fase é
operação humana/agência; o motor entra reexecutando análise/importação para o
delta, com estado próprio de produção.

- [ ] **Delta sync final**: exportar dump atualizado (pedidos, clientes e
      estoque mudam rápido), reanalisar e reimportar com o **estado de
      produção** — idempotência garante que só o novo/alterado entra, sem
      duplicar o que a homologação já provou. Estoque importado perto da
      virada e reconciliado de novo.
- [ ] **Janela de congelamento** combinada: período sem alteração na origem
      (ou com fila de delta) enquanto o destino assume.
- [ ] **Redirects publicados** e testados no domínio real; sitemap e Search
      Console acompanhados nos dias seguintes.
- [ ] **DNS** apontado com TTL preparado com antecedência; certificados e
      e-mails transacionais validados no domínio novo.
- [ ] **Comunicação**: clientes (redefinição de senha), equipe (novo admin,
      novos processos) e suporte avisados com antecedência.
- [ ] **Rollback documentado e ensaiado**: voltar o DNS para a origem dentro
      da janela, o que acontece com pedidos feitos no destino nesse intervalo,
      quem decide e em quanto tempo. Rollback que nunca foi ensaiado é
      hipótese, não plano.
- [ ] **Pós-virada**: monitoramento de pedidos, erros, redirects 404 e
      divergências nos primeiros dias; cópias sensíveis (dump, IR com dados)
      apagadas ao fim do período de reconciliação, conforme
      [seguranca-e-privacidade.md](seguranca-e-privacidade.md).

**Pronto quando:** loja nova vendendo no domínio, redirects respondendo,
pedidos fluindo e rollback ainda disponível até o fim da janela combinada.

## Critérios de pronto e de parada (resumo)

| Avançar só se… | Parar e resolver se… |
| --- | --- |
| IR válida e avisos do scanner/dump lidos | Análise parcial por limite sem cobertura do restante |
| Perguntas respondidas e registradas | Pergunta de mapeamento ou de regra de preço em aberto |
| Especificação revisada compilando e versionada | Correção forçada fora da linguagem em vez de forma nomeada |
| Redirects conferidos slug a slug | URL importante sem redirect correspondente |
| Dry-run batendo com a origem, avisos com dono | Contagem divergente sem explicação |
| Homologação conferida recurso a recurso | Recurso entrando errado sem causa corrigida |
| Reconciliação e replay fechando | Divergência de preço/desconto/frete no replay |
| Compra de teste de ponta a ponta | Etapa manual escondida não documentada |
| Delta, janela, DNS e rollback ensaiados | Sem homologação, sem rollback ou sem janela |

## Armadilhas honestas

As que a prova real e o desenho do motor já conhecem — nenhuma é contornada em
silêncio, todas aparecem como aviso, pergunta ou limite:

- **Imagem de SKU não migra** pelo importador (nem especificações e
  dimensões): SKU nasce inativo e a ativação é trabalho humano/agência.
  Planeje a subida de imagens como frente própria, com a origem dos arquivos
  mapeada.
- **Cupom não carrega desconto**: sem a promoção associada (mesmo `utmSource`
  `storhe-<codigo>`), cupom importado não concede nada. Criar as promoções é
  parte da migração, não detalhe pós-virada.
- **Endereço de cliente não migra** ainda: cliente entra com nome, e-mail,
  documento e telefone; endereço é decisão separada com o cliente.
- **Slug sem URL**: PDP/PLP resolvida por rota dinâmica/fallback na origem
  entra como página sem URL própria — o motor não inventa padrão de URL. O
  redirect de produto/categoria precisa da lista de slugs do banco, completada
  por humano na Fase 5.
- **Prefixo dinâmico**: URL de admin (ou similar) vinda de configuração sai
  como `/{admin_url}/...` com confiança menor, sem valor inventado. Confira
  na origem antes de tratar qualquer rota assim como fato.
- **Regra profunda vira intenção**: condições complexas de promoção, imposto
  ou preço por grupo são detectadas como intenção com evidência, não como
  lógica executável. Recriar e testar no destino (Fases 7–9) é onde a regra
  volta a ser comportamento.
- **Marca genérica**: sem marca por produto na origem, o importador cria uma
  marca com o nome da loja para o produto existir; associar marcas reais é
  revisão obrigatória antes da virada.
- **Warehouse padrão**: `VTEX_WAREHOUSE_ID` sem confirmação (`1_1`) pode
  mandar estoque para o lugar errado. Confirme na conta, na Fase 1.
- **Histórico de pedidos**: não entra no OMS por API documentada. Replay e
  reconciliação usam o histórico; onde ele vai morar para consulta do cliente
  é decisão de projeto, registrada na Fase 1.
- **Esforço heurístico não é orçamento**: a faixa de horas do plano ordena a
  conversa; prazo e preço saem da revisão humana das Fases 3–5.

## Veja também

- [primeiros-passos.md](primeiros-passos.md) — instalação, demos e primeira análise
- [cli-e-api.md](cli-e-api.md) — referência de comandos, flags e exit codes
- [seguranca-e-privacidade.md](seguranca-e-privacidade.md) — arquivos sensíveis e boas práticas
- [geradores-e-importador.md](geradores-e-importador.md) — geradores e importador por dentro
- [prova-real.md](prova-real.md) — números em código real e checklist de homologação VTEX
- [perguntas-frequentes.md](perguntas-frequentes.md) — respostas diretas sobre limites
- [README.md](README.md) — índice da documentação
