/** @type {import('tailwindcss').Config} */
module.exports = {
  // `relative: true`: os caminhos valem a partir DESTE arquivo (Front_End/),
  // não do diretório de trabalho — o Next roda a partir da raiz do monorepo.
  content: {
    relative: true,
    files: [
      "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
      "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
      "../WebSite/src/components/**/*.{js,ts,jsx,tsx,mdx}",
      "../WebSite/src/views/**/*.{js,ts,jsx,tsx,mdx}",
      "../WebSite/src/pages/**/*.{astro,js,ts,jsx,tsx,mdx}",
      "../WebSite/src/layouts/**/*.{astro,js,ts,jsx,tsx,mdx}",
      // lib inclui a config de espaços (Back_end/src/lib/spaces/config.ts), onde ficam as
      // classes de cor (accent) de cada espaço — precisam ser escaneadas aqui.
      "../Back_end/src/lib/**/*.{js,ts,jsx,tsx,mdx}",
      // features (ex.: WebSite/src/features/cookies) ficava fora do content — classes só
      // usadas ali (ex.: variantes lg: do CookieBanner) nunca eram geradas.
      "../WebSite/src/features/**/*.{js,ts,jsx,tsx,mdx}",
    ],
  },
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
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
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
        // Paleta escura real do WhatsApp — só pro widget de atendimento
        // (Front_End/src/components/panel/whatsapp), não usada no resto do painel.
        whatsapp: {
          header: "#202C33",
          bg: "#0B141A",
          sent: "#005C4B",
          received: "#202C33",
          tick: "#53BDEB",
        },
      },
      fontFamily: {
        sans: ["var(--font-montserrat)", "system-ui", "sans-serif"],
        montserrat: ["var(--font-montserrat)", "system-ui", "sans-serif"],
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      backgroundImage: {
        "gradient-brand":
          "linear-gradient(135deg, #123A63 0%, #2563EB 50%, #00B8D9 100%)",
        "gradient-cta": "linear-gradient(135deg, #FF7A1A 0%, #FFB347 100%)",
        "gradient-hero":
          "linear-gradient(135deg, #0F172A 0%, #123A63 60%, #1E3A8A 100%)",
        "gradient-light":
          "linear-gradient(135deg, #FFFFFF 0%, #EEF6FF 50%, #F4F7FB 100%)",
        // Papel de parede do chat — padrão abstrato original (não é a arte
        // proprietária da Meta), formas discretas em baixa opacidade.
        "wa-wallpaper":
          "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cg fill='none' stroke='white' stroke-opacity='0.035' stroke-width='1.5'%3E%3Ccircle cx='20' cy='22' r='3'/%3E%3Ccircle cx='78' cy='48' r='2'/%3E%3Cpath d='M48 82 l10 10 M96 18 l8 8'/%3E%3Ccircle cx='102' cy='96' r='3'/%3E%3Cpath d='M14 70 q8 -10 16 0'/%3E%3Ccircle cx='60' cy='8' r='1.5'/%3E%3Cpath d='M85 100 q8 -8 16 -2'/%3E%3C/g%3E%3C/svg%3E\")",
      },
    },
  },
  plugins: [],
};
