import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

/** O loader do Node descarta o shebang. O transformador do Vitest o mantém e o `#` quebra o parse. Não altera o arquivo. */
function tirarShebangDoPortao() {
  return {
    name: "shebang-do-portao",
    transform(code: string, id: string) {
      const norm = id.replace(/\\/g, "/");
      if (!norm.endsWith("/scripts/ci-verde.mjs") || !code.startsWith("#!")) {
        return null;
      }
      return { code: code.replace(/^#![^\n]*\n/, ""), map: null };
    },
  };
}

// O gateway (Back_end/gateway/) é um pacote Node/CommonJS totalmente separado, com seu
// próprio vitest.config.ts e devDependency de vitest (mesmo padrão de exclusão
// já aplicado no tsconfig/eslint/prettier da raiz) — sem isto, `npm test` na
// raiz também recolhia (e rodava de novo) os testes do gateway.
export default defineConfig({
  plugins: [tirarShebangDoPortao()],
  resolve: {
    // Espelha o path alias "@/*" -> "./Front_End/src/*" do tsconfig.json — o Next.js
    // resolve isso sozinho (webpack/turbopack), mas o vitest não lê tsconfig
    // paths por padrão. Sem isto, qualquer arquivo testado que importe via
    // "@/..." falha com "Cannot find package" só no test runner.
    // @backend, @frontend e @website espelham os aliases de área do tsconfig
    // (docs/arquitetura-pastas.md); só o alvo muda quando os arquivos migrarem.
    alias: {
      "@": fileURLToPath(new URL("./Front_End/src", import.meta.url)),
      "@backend": fileURLToPath(new URL("./Back_end/src", import.meta.url)),
      "@frontend": fileURLToPath(new URL("./Front_End/src", import.meta.url)),
      "@website": fileURLToPath(new URL("./WebSite/src", import.meta.url)),
    },
  },
  // tsconfig.json usa "jsx": "preserve" (o SWC do Next faz a transformação
  // de verdade no build) — o oxc do vitest não segue essa opção sozinho,
  // e sem isto qualquer .tsx testado falha em runtime com "React is not
  // defined". Só afeta a transformação de JSX nos testes; não muda o
  // `environment` (continua "node" por padrão — arquivos que precisam de DOM
  // usam a pragma `// @vitest-environment jsdom` por arquivo).
  oxc: {
    jsx: { runtime: "automatic" },
  },
  test: {
    // `*.smtp-real.test.ts` fala com o provedor de verdade: fica fora da suíte
    // comum e só roda por `npm run test:smtp-real`, com autorização explícita
    // (ver vitest.smtp-real.config.ts).
    exclude: [
      ...configDefaults.exclude,
      "Back_end/gateway/**",
      "e2e/**",
      ".worktrees/**",
      ".backups/**",
      // Repositórios jurídicos locais, com Git próprio (Bug-017).
      "saas/legispro/**",
      "**/*.smtp-real.test.ts",
    ],
    // Proteção fail-closed contra teste de integração rodando num banco
    // que não é de teste — roda ANTES de qualquer teste, resolve
    // TEST_DATABASE_URL/DATABASE_URL e aborta o processo inteiro se o
    // banco não tiver um nome reconhecido como seguro. Ver
    // vitest.setup.ts e test/guard-database.ts.
    setupFiles: ["./vitest.setup.ts"],
    // Feature-076.4: o `next-auth` importa `next/server` sem extensão, o que
    // o Node (ESM) recusa fora do bundler do Next. Transformado pelo Vite, o
    // import resolve como no build e os testes podem usar o handler real do
    // Auth.js (`/api/auth/[...nextauth]`) em vez de dublá-lo.
    server: { deps: { inline: ["next-auth"] } },
  },
});
