/**
 * O SQL de `metas-goals0-cobertura.sql` contra um Postgres real de TESTE
 * (`_test`/`_ci`) — nunca contra dado de produção. Prova que as consultas
 * rodam (tabela, coluna, enum e operador JSON certos) e são de leitura
 * (transação READ ONLY). O conteúdo das linhas depende do que os outros
 * testes deixaram no banco, então aqui só se confere que cada consulta
 * devolve uma lista.
 *
 * Como rodar localmente:
 *   node scripts/run-with-test-env.mjs vitest run Back_end/database/sql/metas-goals0-cobertura.integration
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
  "Back_end/database/sql/metas-goals0-cobertura.sql",
);
const consultas = readSqlStatements(ARQUIVO).filter((s) => s.label !== null);

async function readOnly(sql: string): Promise<unknown[]> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return tx.$queryRawUnsafe<unknown[]>(sql);
  });
}

describe("metas-goals0-cobertura.sql", () => {
  it.each(consultas.map((c) => c.label as string))(
    "%s roda em transação READ ONLY",
    async (label) => {
      requireTestDatabaseUrl();
      const q = consultas.find((c) => c.label === label)!;
      const rows = await readOnly(q.sql);
      expect(Array.isArray(rows)).toBe(true);
    },
  );

  it("Q19 responde se a tabela de recebimentos (release 2) existe", async () => {
    requireTestDatabaseUrl();
    const q = consultas.find((c) => c.label === "Q19")!;
    const [row] = (await readOnly(q.sql)) as {
      invoiceReceiptDisponivel: boolean;
    }[];
    expect(typeof row.invoiceReceiptDisponivel).toBe("boolean");
  });

  it("o banco recusa escrita dentro da transação READ ONLY", async () => {
    requireTestDatabaseUrl();
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
        await tx.$executeRawUnsafe(
          `UPDATE "SalesGoal" SET "period" = "period" WHERE false`,
        );
      }),
    ).rejects.toThrow();
  });
});
