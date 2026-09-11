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
  // tsconfig.json usa "jsx": "preserve" (o SWC do Next faz a transformação
  // de verdade no build) — o esbuild do vitest não segue essa opção sozinho,
  // e sem isto qualquer .tsx testado falha em runtime com "React is not
  // defined". Só afeta a transformação de JSX nos testes; não muda o
  // `environment` (continua "node" por padrão — arquivos que precisam de DOM
  // usam a pragma `// @vitest-environment jsdom` por arquivo).
  esbuild: {
    jsx: "automatic",
  },
  test: {
    exclude: [...configDefaults.exclude, "gateway/**", "e2e/**"],
    // Proteção fail-closed contra teste de integração rodando num banco
    // que não é de teste — roda ANTES de qualquer teste, resolve
    // TEST_DATABASE_URL/DATABASE_URL e aborta o processo inteiro se o
    // banco não tiver um nome reconhecido como seguro. Ver
    // vitest.setup.ts e test/guard-database.ts.
    setupFiles: ["./vitest.setup.ts"],
  },
});
