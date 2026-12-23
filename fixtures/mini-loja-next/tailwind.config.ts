import type { Config } from "tailwindcss";

/** Configuração Tailwind da fixture (só tokens; sem segredo). */
const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        primaria: "#14532d",
        secundaria: "#f59e0b",
        fundo: "#fffaf0",
        texto: "#1f2937",
      },
      fontFamily: {
        principal: ["Inter", "Arial", "sans-serif"],
      },
      borderRadius: {
        loja: "12px",
      },
    },
  },
  plugins: [],
};

export default config;
