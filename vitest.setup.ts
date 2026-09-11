/**
 * Roda ANTES de qualquer arquivo de teste (ver `test.setupFiles` em
 * `vitest.config.ts`) — é o ponto de proteção fail-closed contra teste de
 * integração rodando (mesmo que só leitura de dedup, ou o cleanup do
 * `afterEach`) contra um banco que não é de teste. Ver `test/guard-database.ts`
 * pro raciocínio completo e o incidente real que motivou isso.
 *
 * Ordem de resolução (a mesma que o app real usa, pra este guard validar o
 * valor EFETIVO — nunca um valor diferente do que o Prisma vai realmente
 * usar):
 *   1. `TEST_DATABASE_URL` já setada no processo (preferido — banco de
 *      teste dedicado, ex.: .../leadforge_test, criado vazio via
 *      `prisma migrate deploy`, nunca copiado de dado real);
 *   2. `DATABASE_URL` já setada no processo (ex.: `DATABASE_URL=... npm test`,
 *      convenção já usada por toda a suíte de integração deste repo);
 *   3. `DATABASE_URL` lida direto de `.env`/`.env.local` na raiz do projeto —
 *      é o que aconteceria de qualquer forma quando `@/lib/prisma` importa
 *      `@prisma/client` (o Prisma Client carrega `.env` sozinho em runtime);
 *      resolvendo aqui ANTES, o teste normal (`npm test`, sem nada
 *      exportado na env) continua funcionando exatamente como sempre
 *      funcionou, só que agora VALIDADO antes de qualquer query rodar.
 *
 * O valor resolvido é escrito de volta em `process.env.DATABASE_URL` — é
 * assim que o Prisma Client passa a enxergar o banco certo (ou o de teste,
 * se `TEST_DATABASE_URL` foi usado), sem precisar mudar nenhum arquivo de
 * teste existente.
 *
 * Se o nome do banco resolvido não tiver um sufixo reconhecido como seguro
 * (_test/_dev/_ci) — o que inclui o nome de produção, "leadforge" sem
 * sufixo — o processo de teste inteiro para aqui, antes de qualquer query.
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertSafeTestDatabaseUrl,
  maskDatabaseUrl,
} from "./test/guard-database";

/** Leitura mínima de `KEY=VALUE`, sem dependência nova (não existe dotenv
 *  neste projeto) — só o suficiente pra achar DATABASE_URL, igual o Prisma
 *  Client faz sozinho em runtime (ver comentário do módulo). */
function readDatabaseUrlFromDotenv(): string | undefined {
  for (const filename of [".env.local", ".env"]) {
    const path = resolve(process.cwd(), filename);
    if (!existsSync(path)) continue;
    const content = readFileSync(path, "utf-8");
    for (const line of content.split("\n")) {
      const match = line.match(/^\s*DATABASE_URL\s*=\s*(.*)\s*$/);
      if (match) {
        return match[1].trim().replace(/^["']|["']$/g, "");
      }
    }
  }
  return undefined;
}

const resolvedUrl =
  process.env.TEST_DATABASE_URL ||
  process.env.DATABASE_URL ||
  readDatabaseUrlFromDotenv();

assertSafeTestDatabaseUrl(resolvedUrl);

if (resolvedUrl) {
  process.env.DATABASE_URL = resolvedUrl;
  if (process.env.TEST_DATABASE_URL) {
    console.log(
      `[test-db-guard] usando TEST_DATABASE_URL: ${maskDatabaseUrl(resolvedUrl)}`,
    );
  }
}
