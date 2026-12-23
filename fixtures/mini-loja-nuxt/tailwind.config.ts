import type { Config } from "tailwindcss";

export default {
  content: ["./pages/**/*.vue", "./components/**/*.vue", "./layouts/**/*.vue", "./app.vue"],
  theme: {
    extend: {
      colors: {
        primaria: "#14532d",
        secundaria: "#f59e0b",
        fundo: "#fffaf0",
      },
      fontFamily: {
        sans: ["Inter", "Arial", "sans-serif"],
      },
      borderRadius: {
        card: "12px",
        botao: "999px",
      },
    },
  },
} satisfies Config;
