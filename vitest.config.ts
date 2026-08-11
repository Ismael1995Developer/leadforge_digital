import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

// O gateway (gateway/) é um pacote Node/CommonJS totalmente separado, com seu
// próprio vitest.config.ts e devDependency de vitest (mesmo padrão de exclusão
// já aplicado no tsconfig/eslint/prettier da raiz) — sem isto, `npm test` na
// raiz também recolhia (e rodava de novo) os testes do gateway.
export default defineConfig({
  resolve: {
    // Espelha o path alias "@/*" -> "./src/*" do tsconfig.json — o Next.js
    // resolve isso sozinho (webpack/turbopack), mas o vitest não lê tsconfig
    // paths por padrão. Sem isto, qualquer arquivo testado que importe via
    // "@/..." falha com "Cannot find package" só no test runner.
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    exclude: [...configDefaults.exclude, "gateway/**", "e2e/**"],
  },
});
