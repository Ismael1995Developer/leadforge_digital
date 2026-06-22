/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      // === Identidade LeadForge Digital (Doc 03) ===
      // navy = base de confiança/tecnologia · orange = energia/ação (CTA)
      // cyan = inovação/digital (destaques/links). NUNCA preto puro como base.
      colors: {
        navy: {
          50: "#eef1fb",
          100: "#d6ddf5",
          200: "#b0bdeb",
          300: "#8096dd",
          400: "#5570cb",
          500: "#3450b0",
          600: "#284099",
          700: "#1f3179",
          800: "#16245c",
          900: "#0b1f66",
          950: "#081449",
        },
        orange: {
          50: "#fff5ec",
          100: "#ffe8d2",
          200: "#ffcfa0",
          300: "#ffae63",
          400: "#ff8a00",
          500: "#f2531b",
          600: "#d23f10",
          700: "#ae3110",
          800: "#8a2914",
          900: "#722413",
        },
        cyan: {
          50: "#eaf7fd",
          100: "#cdeefb",
          200: "#9fdef7",
          300: "#66caf1",
          400: "#38b6ea",
          500: "#1fa9e6",
          600: "#1488c0",
          700: "#136b99",
          800: "#155a7e",
          900: "#164b69",
        },
        brand: {
          navy: "#0b1f66",
          orange: "#f2531b",
          amber: "#ff8a00",
          cyan: "#1fa9e6",
        },
      },
      fontFamily: {
        sans: ["var(--font-montserrat)", "system-ui", "sans-serif"],
        montserrat: ["var(--font-montserrat)", "system-ui", "sans-serif"],
      },
      backgroundImage: {
        // gradiente de energia/ação (CTA) — laranja
        "gradient-cta": "linear-gradient(135deg, #f2531b 0%, #ff8a00 100%)",
        // gradiente da marca — navy -> ciano
        "gradient-brand": "linear-gradient(135deg, #0b1f66 0%, #1fa9e6 100%)",
        // fundo hero — navy profundo
        "gradient-hero":
          "linear-gradient(135deg, #081449 0%, #0b1f66 60%, #16245c 100%)",
      },
    },
  },
  plugins: [],
};
