/**
 * Roda ANTES de qualquer arquivo de teste (ver `test.setupFiles` em
 * `vitest.config.ts`). Ver `test/guard-database.ts` pro raciocínio completo
 * e o incidente real que motivou isso — aqui só a parte GLOBAL da proteção.
 *
 * Duas camadas, deliberadamente diferentes:
 *
 * 1. GLOBAL (este arquivo): roda pra TODOS os ~275 arquivos de teste deste
 *    repo, a maioria puramente unitária (nunca toca Prisma). Por isso NÃO
 *    pode abortar a suíte inteira só porque `TEST_DATABASE_URL` está
 *    ausente — isso quebraria todo teste unitário à toa. O que ele faz:
 *      - se `TEST_DATABASE_URL` estiver setada: valida contra a allowlist
 *        (`_test`/`_ci` — NUNCA `_dev`/produção/staging) e ABORTA a suíte
 *        inteira se for insegura (um valor errado configurado de propósito
 *        merece parar tudo, não só a suíte que o usaria); se válida, grava
 *        em `process.env.DATABASE_URL` (é o que o Prisma Client lê) — todo
 *        teste, inclusive os antigos, passa a usar o banco de teste.
 *      - se `TEST_DATABASE_URL` estiver AUSENTE: NÃO resolve nem valida
 *        `DATABASE_URL`/`.env` — isso seria exatamente o fallback
 *        "conveniente" que criou o incidente real (ver guard-database.ts).
 *        `process.env.DATABASE_URL` fica como está; qualquer suíte antiga
 *        que dependa dela (via `.env` = leadforge_dev, ainda sem migração
 *        pra `leadforge_test` — dívida técnica documentada) roda por conta
 *        própria, SEM a proteção deste guard. Um aviso é impresso uma vez.
 *
 * 2. ESTRITA, por arquivo (`requireTestDatabaseUrl()`, chamada no TOPO de
 *    cada suíte de integração desta feature — `repository.integration.test.ts`,
 *    `import.integration.test.ts`, `identity.integration.test.ts`): exige
 *    `TEST_DATABASE_URL` de verdade, sem fallback nenhum, e aborta ANTES de
 *    qualquer query se estiver ausente ou inválida. É o gate que garante
 *    que as suítes que este trabalho introduziu/estendeu nunca rodam sem a
 *    proteção — mesmo que alguém rode só esse arquivo sozinho, sem passar
 *    pelo setup global antes.
 */

import {
  assertSafeTestDatabaseUrl,
  maskDatabaseUrl,
} from "./test/guard-database";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (testDatabaseUrl) {
  assertSafeTestDatabaseUrl(testDatabaseUrl);
  process.env.DATABASE_URL = testDatabaseUrl;
  console.log(
    `[test-db-guard] usando TEST_DATABASE_URL: ${maskDatabaseUrl(testDatabaseUrl)}`,
  );
} else {
  console.warn(
    "[test-db-guard] TEST_DATABASE_URL não configurada — nenhuma proteção de banco " +
      "ativa nesta execução. Suítes de integração desta feature (prospect/clientes " +
      "identity/import) exigem TEST_DATABASE_URL explicitamente e vão abortar sozinhas " +
      "se tentarem rodar sem ela. Suítes de integração PRÉ-EXISTENTES fora desta feature " +
      "ainda dependem de DATABASE_URL/.env (leadforge_dev) sem esta proteção — dívida " +
      "técnica conhecida, ver test/guard-database.ts.",
  );
}
