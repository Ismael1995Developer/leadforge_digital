import { configDefaults, defineConfig } from "vitest/config";

// O gateway (gateway/) é um pacote Node/CommonJS totalmente separado, com seu
// próprio vitest.config.ts e devDependency de vitest (mesmo padrão de exclusão
// já aplicado no tsconfig/eslint/prettier da raiz) — sem isto, `npm test` na
// raiz também recolhia (e rodava de novo) os testes do gateway.
export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "gateway/**"],
  },
});
