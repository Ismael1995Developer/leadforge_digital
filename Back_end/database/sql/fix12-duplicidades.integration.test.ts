/**
 * O SQL de `fix12-duplicidades.sql` contra um Postgres real de TESTE
 * (`_test`/`_ci`) — nunca contra dado de produção. Prova que as consultas
 * rodam (tabela e coluna certas) e são de leitura (transação READ ONLY).
 * Com os índices únicos da migration FIX.12 já aplicados, o resultado esperado
 * é vazio; a prova de que ELAS enxergam duplicata é feita criando-a num schema
 * sem o índice, o que este teste não faz (não altera o banco de teste).
 *
 * Como rodar localmente:
 *   node scripts/run-with-test-env.mjs vitest run Back_end/database/sql/fix12-duplicidades.integration
 */

import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../test/guard-database";
import { readSqlStatements } from "./statements";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ARQUIVO = join(
  process.cwd(),
  "Back_end/database/sql/fix12-duplicidades.sql",
);
const consultas = readSqlStatements(ARQUIVO).filter((s) => s.label !== null);

describe("fix12-duplicidades.sql", () => {
  it("tem as 5 consultas Q01–Q05", () => {
    expect(consultas.map((c) => c.label)).toEqual([
      "Q01",
      "Q02",
      "Q03",
      "Q04",
      "Q05",
    ]);
  });

  it.each(["Q01", "Q02", "Q03", "Q04", "Q05"])(
    "%s roda em transação READ ONLY e não acha duplicata (índices únicos ativos)",
    async (label) => {
      requireTestDatabaseUrl();
      const q = consultas.find((c) => c.label === label)!;
      const rows = await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
        return tx.$queryRawUnsafe<unknown[]>(q.sql);
      });
      expect(rows).toEqual([]);
    },
  );

  it("o banco recusa escrita dentro da transação READ ONLY", async () => {
    requireTestDatabaseUrl();
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
        await tx.$executeRawUnsafe(
          `UPDATE "Invoice" SET "description" = "description" WHERE false`,
        );
      }),
    ).rejects.toThrow();
  });
});
