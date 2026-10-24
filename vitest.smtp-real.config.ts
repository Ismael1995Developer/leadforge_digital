import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Envio SMTP REAL — separado da suíte comum e desligado por padrão.
 *
 * A suíte comum (`vitest.config.ts`) exclui `*.smtp-real.test.ts` e, pelo
 * setup, torna o envio real impossível (ver `test/guard-smtp.ts`). Este é o
 * único caminho em que um teste pode falar com o provedor, e só com a
 * autorização explícita de `src/lib/email/smtp-guard.ts`:
 *
 *   LEADFORGE_SMTP_REAL_TEST=autorizo-envio-real \
 *   SMTP_REAL_TEST_TO=<caixa de teste sua> \
 *   npm run test:smtp-real
 *
 * com SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS exportados no shell. Nada aqui
 * carrega o `.env` nem toca banco. Sem a frase exata, o teste é pulado.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@backend": fileURLToPath(new URL("./src/lib", import.meta.url)),
      "@frontend": fileURLToPath(new URL("./src/components", import.meta.url)),
      "@website": fileURLToPath(
        new URL("./src/components/sections", import.meta.url),
      ),
    },
  },
  test: {
    include: ["test/smtp-real/**/*.smtp-real.test.ts"],
  },
});
