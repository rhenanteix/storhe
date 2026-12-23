# Sto**rhe** — arquitetura de leitores e frontend

> O **rhe** vai sempre em negrito onde a marca aparecer escrita.

Decisão: **pensar o todo agora, construir em fatias.** A arquitetura nasce
universal — qualquer linguagem de backend, qualquer frontend, qualquer
banco — mas a implementação prova um caminho completo de cada vez, começando
por Laravel + Blade → VTEX/FastStore. Pensar universal depois custa
reescrita; construir tudo de uma vez custa nunca lançar.

## Uma loja tem três dimensões independentes

Um ecommerce não é "feito em X". Ele é a combinação de três coisas que variam
separadas, e o leitor precisa tratar cada uma com a peça certa:

| Dimensão | Exemplos reais | Quem lê |
| --- | --- | --- |
| Backend / regras | PHP (Laravel, Symfony, WooCommerce, Magento), JS/TS (Node, Nest, Next), Python (Django, Saleor), Ruby (Rails, Spree), Java (Spring), C# (.NET), Go | Leitor de linguagem + leitor de framework |
| Frontend / vitrine | Blade, Twig, ERB, React/Next, Vue/Nuxt, Angular, Svelte, jQuery + templates, tema de plataforma | Leitor de apresentação |
| Dados | MySQL, PostgreSQL, MongoDB, SQL Server, APIs, CSV, ERP | Leitor de dados |

Exemplo: Laravel + Vue + MySQL e Django + React + Postgres são lojas
diferentes nas três dimensões, mas produzem a **mesma Store IR**. É isso que
evita um conversor artesanal para cada combinação.

## Como um leitor funciona (SDK de leitores)

Todo leitor é um plugin com o mesmo contrato, independente da linguagem em
que ele próprio é escrito:

1. **Declara capacidades** — o que sabe ler (linguagem, framework, banco) e
   com que profundidade.
2. **Recebe** o projeto em sandbox descartável, sem rede e sem segredos.
3. **Devolve fragmentos de Store IR** — entidades, regras, páginas,
   componentes, integrações, URLs — cada item com **evidência** (arquivo e
   linha) e **confiança**.
4. **Nunca decide sozinho** item crítico: confiança baixa vira pergunta para
   humano, não chute silencioso.

### Duas passadas de leitura

- **Passada universal (tree-sitter):** um parser geral com gramáticas para
  dezenas de linguagens faz o inventário rápido de qualquer código —
  arquivos, símbolos, rotas prováveis, dependências — mesmo de linguagem sem
  leitor dedicado ainda. Loja em linguagem exótica já sai com diagnóstico,
  não com erro.
- **Passada profunda (parser nativo):** onde existe leitor dedicado, ele usa
  a ferramenta da própria linguagem (php-parser no PHP, compilador TS no
  TypeScript, AST do Python, Roslyn no C#) e entende a semântica: esta
  função é uma regra de desconto, aquela tabela é o catálogo, este observer
  dispara e-mail.

Prioridade de leitores profundos, por mercado brasileiro de ecommerce sob
medida: **PHP/Laravel → JS/TS → WooCommerce/Magento (PHP) → Python/Django →
Ruby/Rails → Java/.NET**. A ordem pode mudar com demanda real; a arquitetura
não muda.

## O frontend: não converter template, extrair a experiência

Blade não vira React linha a linha — isso gera código feio e frágil. O
leitor de apresentação extrai a **especificação da experiência** para a
Store IR, e o gerador constrói a vitrine nova do jeito certo no destino:

### O que o leitor de frontend extrai

- **Mapa de páginas e rotas**: home, categoria (PLP), produto (PDP), busca,
  carrinho, conta, blog, institucionais — com URLs e metadados de SEO.
- **Seções e componentes por página**: hero, vitrine de produtos, banner,
  depoimentos, FAQ, newsletter, menu, rodapé — o que cada um mostra e de
  onde vêm os dados.
- **Identidade visual como tokens**: cores, fontes, espaçamentos, raios,
  sombras, breakpoints — extraídos de CSS/Tailwind/tema, não de screenshot.
- **Conteúdo e mídia**: textos, banners, imagens e vídeos, com origem e
  destino de cada arquivo.
- **Interações**: filtros, ordenação, busca, quick view, seletor de
  variação, cálculo de frete na PDP, formulários e validações.
- **Eventos e tags**: analytics, pixels e eventos de funil que precisam
  continuar existindo na loja nova.

### Como cada componente é classificado

| Classe | Significado | Exemplo |
| --- | --- | --- |
| Nativo | O destino já tem | Busca, carrinho, checkout, login VTEX |
| Seção gerada | Vira seção/componente padrão do destino com o conteúdo migrado | Hero, vitrine, FAQ, newsletter |
| Componente customizado | Precisa de código novo no destino | Configurador de produto, quiz, calculadora |
| Conteúdo | Vira entrada no CMS headless | Blog, páginas institucionais, banners |
| Descartar | Não migra, com motivo registrado | Admin próprio, checkout próprio |

### Como o gerador entrega (FastStore)

- Componentes React e seções FastStore gerados a partir da especificação,
  usando os tokens visuais extraídos — a loja nova nasce com a cara da
  antiga, mas com código limpo do destino.
- Conteúdo editável vai para o Headless CMS: o lojista edita banner e texto
  sem depender de dev, como fazia antes.
- Rotas equivalentes + redirects 301 de tudo que mudou de endereço.
- **Paridade visual provada**: screenshots origem × destino em desktop e
  mobile com diff visual, testes de interação automatizados (buscar,
  filtrar, adicionar ao carrinho, comprar em homologação), acessibilidade e
  performance (Core Web Vitals) no relatório.

## O todo, em uma imagem

```text
                    ┌─ leitor PHP/Laravel ─┐
 backend ────────── ├─ leitor JS/TS        ├─ regras, entidades
                    ├─ leitor Python/Ruby… ┘
 frontend ───────── ├─ leitor de apresentação ─ páginas, componentes, tokens
 dados ──────────── └─ leitor de dados ──────── catálogo, clientes, pedidos
                              │
                         STORE IR
                    (contrato único, versionado)
                              │
              ┌───────────────┼────────────────┐
        gerador VTEX/    gerador Shopify    gerador Woo…
        FastStore
                              │
              importador idempotente + validador de paridade
```

## Regra de construção

- **Arquitetura universal desde já**: contrato de leitor, Store IR com
  apresentação e tokens, classificação de componentes.
- **Implementação em fatias verticais**: primeiro Laravel + Blade →
  FastStore de ponta a ponta provado; depois cada leitor/gerador novo entra
  como plugin, sem tocar no núcleo.
- **Nenhuma fatia é mock**: cada uma termina com teste, evidência e limite
  declarado do que ainda não faz.
