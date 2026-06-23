/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    // lib inclui a config de espaços (src/lib/spaces/config.ts), onde ficam as
    // classes de cor (accent) de cada espaço — precisam ser escaneadas aqui.
    "./src/lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  // dark: apenas via classe manual — site marketing sempre light; painel admin pode ativar
  darkMode: "class",
  theme: {
    extend: {
      // =====================================================================
      // Paleta LeadForge Digital — versão light/vibrante
      // Fonte única de verdade: alterar aqui propaga para todo o site.
      //
      // navy   = Azul Autoridade/Estratégico (institucional + digital)
      // orange = Laranja Energia (CTA / conversão)
      // cyan   = Ciano Tecnologia (ícones, detalhes, cards)
      // =====================================================================
      colors: {
        navy: {
          50: "#EEF6FF",
          100: "#D1E9FF",
          200: "#A3D1FF",
          300: "#66B3FF",
          400: "#3B8FE8",
          500: "#2563EB", // Azul Estratégico — botões, links
          600: "#1D4ED8",
          700: "#1A3F99",
          800: "#1E3A8A",
          900: "#123A63", // Azul Autoridade — seções accent dark
          950: "#0F172A", // Muito escuro — rodapé, texto forte
        },
        orange: {
          50: "#FFF7ED",
          100: "#FFEDD5",
          200: "#FED7AA",
          300: "#FDC06E",
          400: "#FFB347", // gradiente CTA claro
          500: "#FF7A1A", // Laranja Energia — CTA principal
          600: "#E5640A",
          700: "#C2570A",
          800: "#9A4508",
          900: "#7C3A08",
          950: "#431407",
        },
        cyan: {
          50: "#ECFEFF",
          100: "#CFFAFE",
          200: "#A5F3FC",
          300: "#67E8F9",
          400: "#22D3EE",
          500: "#00B8D9", // Ciano Tecnologia — ícones, detalhes
          600: "#0891B2",
          700: "#0E7490",
          800: "#155E75",
          900: "#164E63",
          950: "#083344",
        },
        teal: {
          400: "#2DD4BF",
          500: "#14B8A6", // Verde Conhecimento — selos, indicadores
          600: "#0D9488",
        },
        brand: {
          navy: "#123A63",
          blue: "#2563EB",
          orange: "#FF7A1A",
          cyan: "#00B8D9",
          teal: "#14B8A6",
        },
      },
      fontFamily: {
        sans: ["var(--font-montserrat)", "system-ui", "sans-serif"],
        montserrat: ["var(--font-montserrat)", "system-ui", "sans-serif"],
      },
      backgroundImage: {
        "gradient-brand":
          "linear-gradient(135deg, #123A63 0%, #2563EB 50%, #00B8D9 100%)",
        "gradient-cta": "linear-gradient(135deg, #FF7A1A 0%, #FFB347 100%)",
        "gradient-hero":
          "linear-gradient(135deg, #0F172A 0%, #123A63 60%, #1E3A8A 100%)",
        "gradient-light":
          "linear-gradient(135deg, #FFFFFF 0%, #EEF6FF 50%, #F4F7FB 100%)",
      },
    },
  },
  plugins: [],
};
