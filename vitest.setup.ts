/**
 * Roda ANTES de qualquer arquivo de teste (ver `test.setupFiles` em
 * `vitest.config.ts`). Ver `test/guard-database.ts` pro raciocínio completo
 * e o incidente real que motivou isso — aqui só a parte GLOBAL da proteção.
 *
 * **Regra única: nenhum teste alcança banco que não seja `_test`/`_ci`.**
 *
 * `resolveTestDatabaseUrl` decide a `DATABASE_URL` da execução inteira:
 *
 *   - `TEST_DATABASE_URL` presente e segura → é ela quem vale, para TODOS os
 *     testes (inclusive os antigos, que liam `.env`).
 *   - `TEST_DATABASE_URL` presente e INSEGURA (dev, staging, produção) →
 *     aborta a suíte inteira. Um valor errado configurado de propósito merece
 *     parar tudo, não só a suíte que o usaria.
 *   - `TEST_DATABASE_URL` AUSENTE → `DATABASE_URL` é substituída por uma URL
 *     impossível de conectar. Antes daqui, este caso apenas avisava e deixava
 *     o `.env` (= `leadforge_dev`) valer; foi assim que o banco de
 *     desenvolvimento acumulou tenants de teste órfãos e milhares de linhas
 *     gravadas pelo script de repair. Não há mais fallback.
 *
 * A maioria dos ~356 arquivos de teste é unitária e nunca abre conexão —
 * esses seguem rodando normalmente em qualquer um dos casos. Quem toca o
 * banco sem `TEST_DATABASE_URL` falha na primeira query, com o nome do banco
 * dizendo o que fazer, em vez de gravar no lugar errado em silêncio.
 */

import { afterAll, afterEach, beforeAll, expect, vi } from "vitest";
import {
  isIntegrationTestPath,
  maskDatabaseUrl,
  resolveTestDatabaseUrl,
} from "./test/guard-database";
import {
  assertNoSmtpGuardAttempts,
  installSmtpNetworkGuard,
  neutralizeSmtp,
} from "./test/guard-smtp";
import {
  assertNoTelegramGuardAttempts,
  neutralizeTelegram,
} from "./test/guard-telegram";

const { url, blocked } = resolveTestDatabaseUrl(process.env.TEST_DATABASE_URL);
process.env.DATABASE_URL = url;

// SEC-009: os testes simulam UM proxy confiável que anexa o IP ao
// X-Forwarded-For (contrato `xff:1`). Sem contrato, nenhum cabeçalho de IP
// vale — testado em `Back_end/src/lib/security/client-ip.test.ts`.
process.env.TRUSTED_PROXY ??= "xff:1";

// Nenhum teste alcança o SMTP real (ver test/guard-smtp.ts). Antes de qualquer
// import que instancie o Prisma, que carrega o `.env` com as credenciais.
neutralizeSmtp(process.env);
installSmtpNetworkGuard();

// Quem chegou ao limite de saída SMTP sem mock é reprovado — o de cada teste
// aqui, o dos hooks do arquivo (beforeAll/afterAll) no fim.
afterEach(() => assertNoSmtpGuardAttempts("Este teste"));
afterAll(() => assertNoSmtpGuardAttempts("Um hook deste arquivo"));

// Nem a Bot API real do Telegram (ver test/guard-telegram.ts): sem o token do
// `.env`, e quem chegar ao cliente sem transporte injetado é reprovado.
neutralizeTelegram(process.env);
afterEach(() => assertNoTelegramGuardAttempts("Este teste"));
afterAll(() => assertNoTelegramGuardAttempts("Um hook deste arquivo"));

// E-mail com horário comercial: a decisão "envia agora ou enfileira" não pode
// depender da hora em que a suíte roda. Por padrão o expediente está ABERTO;
// quem testa fila/fora do horário declara o próprio `vi.mock` do módulo (a
// declaração do arquivo substitui esta). Função comum, não `vi.fn`, para
// sobreviver a `vi.resetAllMocks()` dos arquivos.
vi.mock("@backend/lib/email/business-hours", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/business-hours")>();
  return {
    ...real,
    evaluateBusinessHours: async (now: Date = new Date()) => ({
      open: true,
      nextOpening: now,
      timezone: "America/Sao_Paulo",
    }),
  };
});

/**
 * Corte ANTES de qualquer operação, não na primeira query.
 *
 * A URL bloqueada já impede o dano, mas o erro só apareceria quando a suíte
 * tentasse conectar — depois de `beforeEach`, fixtures e possivelmente vários
 * testes. Um arquivo de integração sem banco seguro não tem o que fazer, e
 * dizer isso de cara vale mais que uma cascata de "Can't reach database".
 *
 * Registrado aqui, no setup global, vale para TODO arquivo `*.integration.*`
 * — inclusive rodado sozinho, sem Makefile. Arquivo unitário não é afetado.
 */
beforeAll(() => {
  if (!blocked) return;
  const arquivo = expect.getState().testPath ?? "";
  if (!isIntegrationTestPath(arquivo)) return;
  throw new Error(
    "ABORTADO antes de qualquer operação: suíte de integração sem TEST_DATABASE_URL. " +
      "Nunca cai para DATABASE_URL/.env (= leadforge_dev, com dado real). " +
      "Rode com `set -a; . ./.env.prospect.test.local; set +a` ou exporte " +
      "TEST_DATABASE_URL apontando para um banco _test/_ci.",
  );
});

if (blocked) {
  console.warn(
    "[test-db-guard] TEST_DATABASE_URL ausente — acesso a banco BLOQUEADO nesta " +
      "execução. Testes unitários seguem normalmente; qualquer teste que abrir " +
      "conexão vai falhar de imediato, de propósito. Para rodar integração: " +
      "`set -a; . ./.env.prospect.test.local; set +a` (ou exporte " +
      "TEST_DATABASE_URL apontando para um banco _test/_ci).",
  );
} else {
  console.log(
    `[test-db-guard] usando TEST_DATABASE_URL: ${maskDatabaseUrl(url)}`,
  );
}
