import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // `session.ts` exige WPP_GATEWAY_TOKEN em módulo (ver env.ts) — sem isto,
    // qualquer teste que importe (direta ou transitivamente) `./session`
    // falha ao carregar, mesmo sem usar nada relacionado a autenticação.
    // Valor fixo só para teste, nunca usado para autenticar de verdade.
    env: {
      WPP_GATEWAY_TOKEN: "test-token",
    },
  },
});
