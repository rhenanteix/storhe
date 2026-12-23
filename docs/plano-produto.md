# Sto**rhe** — plano de produto (backend primeiro)

> O **rhe** vai sempre em negrito onde a marca aparecer escrita.

Meta do primeiro produto completo: **migrar um ecommerce Laravel inteiro para
VTEX com FastStore** — código, base de dados, regras de negócio, vitrine,
integrações e SEO — com validação de paridade antes da virada. Backend
primeiro: API, workers e CLI. Painel visual só depois que o motor provar
valor em migrações reais.

## Princípio: o produto é o protocolo, não uma linguagem só

A Sto**rhe** não é "um sistema em Node". É um motor com um contrato no meio
— a **Store IR** — e peças plugáveis dos dois lados. Cada peça usa a
linguagem certa para o trabalho dela e conversa com o núcleo só pela Store
IR (JSON versionado). Trocar ou adicionar uma peça nunca exige reescrever o
resto.

| Peça | Linguagem | Por quê |
| --- | --- | --- |
| Núcleo: API, orquestração, fila, Store IR, relatório | TypeScript/Node | Destinos falam JS/TS; gargalo é I/O e fila, não CPU; tipagem protege o contrato da IR |
| Leitor Laravel/PHP | **PHP** (worker isolado) | Só o ecossistema PHP entende PHP de verdade: AST com nikic/php-parser, rotas/models/config do Laravel sem chute de regex |
| Leitor JS/TS, Blade/Vue/React | TypeScript | Parser nativo da linguagem de origem e do destino |
| Extração e reconciliação de dados | SQL + TypeScript | Dump/schema direto da fonte; conferência por contagem, soma e hash |
| Gerador VTEX/FastStore | TypeScript/React | FastStore é React/Jamstack; APIs VTEX são REST/GraphQL |
| Gerador Shopify | TypeScript | Liquid/Hydrogen/Functions são JS |
| Parsers pesados futuros (Java, C#) | Worker na linguagem da origem | Mesmo padrão do leitor PHP: quem lê é quem conhece a linguagem |
| IA (classificação, regra ambígua) | Serviço atrás de interface | Só com metadados e evidência; nunca decide sozinha item crítico |

Regra de ouro: **linguagem nova só entra quando ela lê ou gera algo que a
atual lê ou gera mal.** Poliglota por vaidade vira custo; poliglota por
fronteira (origem/destino) vira precisão.

## "Sem erros" não existe. Existe provado.

Nenhuma migração séria promete zero erro. O que a Sto**rhe** vende é
**paridade provada antes da virada**:

1. **Dry-run completo** numa conta VTEX de homologação, sem tocar produção.
2. **Reconciliação de dados**: contagens, somas (pedidos, estoque, preços) e
   hashes origem × destino, com relatório de divergências.
3. **Replay de pedidos históricos**: repetir pedidos reais da loja antiga na
   nova e comparar preço, desconto, frete e total centavo a centavo.
4. **Validação de URLs/SEO**: todo endereço antigo com destino ou redirect
   301 testado.
5. **Ensaio de virada e rollback**: delta sync final (pedidos/clientes/
   estoque novos), janela de congelamento curta e plano de volta documentado.
6. **Portões humanos**: regra de negócio crítica e integração sem
   documentação param para aprovação. O motor aponta onde; não chuta.

## O que "migrar tudo" significa em Laravel → VTEX/FastStore

| Frente | Origem (Laravel) | Destino (VTEX + FastStore) |
| --- | --- | --- |
| Catálogo | Models/migrations + tabelas de produtos, variações, atributos, imagens | Catalog API: categorias, marcas, produtos, SKUs, especificações, mídia |
| Preço e estoque | Tabelas e regras de preço, promoções, tabelas por cliente | Pricing, promoções VTEX, logística/estoque; regra sem equivalente vira app VTEX IO |
| Clientes e pedidos | Tabelas de clientes, endereços, pedidos, itens, cupons | Master Data/clientes, histórico de pedidos, cupons recriados |
| Regras de negócio | Controllers, services, observers, jobs (desconto, frete, fidelidade, B2B) | Configuração nativa quando existe; app/Function quando não existe; manual sinalizado quando é decisão |
| Vitrine | Blade/Vue/React, rotas, páginas, banners, blog | Componentes e seções FastStore, conteúdo no Headless CMS, rotas equivalentes |
| Busca e SEO | URLs, slugs, metadados, sitemap | Intelligent Search, redirects 301, metadados preservados |
| Checkout e conta | Carrinho/checkout/admin próprios | **Descartados**: checkout, login e Minha Conta são nativos VTEX |
| Integrações | ERP, gateway, frete, e-mail, analytics (config e services) | Apps VTEX IO ou serviço externo reconectado, com reconciliação |
| Operação | Cron/jobs, e-mails transacionais, relatórios | Rotinas VTEX/apps equivalentes ou serviço mantido fora, inventariado |

## Fases até o produto funcional

### Fase 0 — Diagnóstico (feito, v0)
Inventário com evidência, classificação, Store IR v0, relatório e artefatos
iniciais Shopify/VTEX. 9/9 testes, repo público MIT.

### Fase 1 — Leitor Laravel de verdade (worker PHP)
- Worker PHP isolado com nikic/php-parser: AST de controllers, services,
  models, rotas, migrations, Blade.
- Leitura de schema real (dump SQL) e mapeamento tabela→entidade com
  confiança e evidência.
- Extração de regras como intenção na Store IR v1 (condição → efeito), não
  como texto solto.
- **Pronto quando:** numa loja Laravel real, o inventário bate com a revisão
  manual de um dev que conhece a loja.

### Fase 2 — Store IR v1 completa
- Schemas versionados de catálogo, clientes, pedidos, regras, páginas,
  integrações e URLs, com validação automática.
- Mapa de IDs origem→destino persistido (base da idempotência).
- **Pronto quando:** leitores e geradores só conversam pela IR e um teste de
  contrato quebra se alguém furar o formato.

### Fase 3 — Importador VTEX idempotente
- Catálogo, preço, estoque, clientes e pedidos via APIs oficiais, em lotes,
  com retomada, dry-run e relatório de divergências.
- Credenciais da conta VTEX em cofre, nunca no código nem no relatório.
- **Pronto quando:** importar duas vezes seguidas não duplica nada e a
  reconciliação fecha em homologação.

### Fase 4 — Gerador FastStore
- Seções/componentes a partir das páginas de origem, conteúdo no Headless
  CMS, busca configurada, redirects gerados e testados.
- **Pronto quando:** a vitrine de homologação navega, busca e compra de
  ponta a ponta com o catálogo migrado.

### Fase 5 — Validador de paridade
- Replay de pedidos, comparação de totais, checagem de URLs e de busca,
  relatório de divergências por gravidade.
- **Pronto quando:** o relatório de paridade é o documento que o lojista
  assina para autorizar a virada.

### Fase 6 — Produto backend (SaaS)
- Tenants, API keys, upload/clone do repo e dump em sandbox sem rede,
  fila de jobs com workers descartáveis, storage de artefatos, webhooks de
  progresso, auditoria, retenção e exclusão LGPD, cobrança por migração.
- **Pronto quando:** uma agência roda uma migração inteira pela API sem a
  gente tocar no servidor.

### Fase 7 — Novos pares
- Shopify como destino completo; WooCommerce, Magento e Nuvemshop como
  origens/destinos. Cada um é um leitor ou gerador novo sobre a mesma IR.

## Modelo de receita (backend primeiro)

1. **Diagnóstico pago** por loja (relatório + plano): valida dor e gera caixa
   antes do motor completo.
2. **Migração assistida** por projeto, com o motor fazendo o pesado.
3. **SaaS por migração** para agências, quando a Fase 6 fechar.

## Segurança desde o desenho

- Código do cliente é lido em sandbox descartável, sem rede e sem segredos;
  `.env` nunca é lido.
- Dump de banco e dados pessoais: minimização, criptografia em repouso,
  retenção curta e exclusão comprovável (LGPD).
- Toda escrita no destino é idempotente, retomável e auditável.
