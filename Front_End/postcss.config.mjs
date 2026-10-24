import path from "node:path";
import { fileURLToPath } from "node:url";

// O Next roda a partir da raiz do monorepo (não troca o diretório de trabalho
// para Front_End/), e o plugin do Tailwind procura a config no diretório de
// trabalho. Caminho explícito para não depender disso.
const aqui = path.dirname(fileURLToPath(import.meta.url));

const config = {
  plugins: {
    tailwindcss: { config: path.join(aqui, "tailwind.config.js") },
    autoprefixer: {},
  },
};

export default config;
