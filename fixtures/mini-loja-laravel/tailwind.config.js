/** Configuração Tailwind da fixture (só tokens; sem segredo). */
module.exports = {
  theme: {
    extend: {
      colors: {
        primaria: "#14532d",
        secundaria: "#f59e0b",
        fundo: "#fffaf0",
      },
      fontFamily: {
        principal: ["Inter", "Arial", "sans-serif"],
      },
      borderRadius: {
        loja: "12px",
      },
    },
  },
};
