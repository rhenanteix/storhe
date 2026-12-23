// Mini Loja fictícia em Nuxt — fixture de teste de migração, não é loja real.
export default defineNuxtConfig({
  compatibilityDate: "2024-07-01",
  css: ["~/assets/css/main.css"],
  app: {
    head: {
      title: "Mini Loja",
      meta: [
        {
          name: "description",
          content: "Mini Loja: produtos selecionados com entrega para todo o Brasil e frete grátis acima de R$ 299.",
        },
      ],
      htmlAttrs: { lang: "pt-BR" },
    },
  },
});
