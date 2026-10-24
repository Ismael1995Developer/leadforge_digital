/**
 * O SQL de `auditoria-logos-svg.sql` contra um Postgres real de TESTE
 * (`_test`/`_ci`) — nunca contra dado de produção. Prova que as consultas
 * rodam (tabela e coluna certas), são de leitura (transação READ ONLY) e acham
 * o logo em SVG sem tocar nos demais.
 *
 * Como rodar localmente:
 *   node scripts/run-with-test-env.mjs vitest run Back_end/database/sql/auditoria-logos-svg.integration
 */

import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../test/guard-database";
import { readSqlStatements } from "./statements";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ARQUIVO = join(
  process.cwd(),
  "Back_end/database/sql/auditoria-logos-svg.sql",
);
const consultas = readSqlStatements(ARQUIVO).filter((s) => s.label !== null);

type Linha = Record<string, unknown>;

async function rodar(label: string): Promise<Linha[]> {
  const q = consultas.find((c) => c.label === label);
  if (!q) throw new Error(`Consulta ${label} não existe no arquivo.`);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return tx.$queryRawUnsafe<Linha[]>(q.sql);
  });
}

const TENANT = `test-logos-${randomUUID()}`;
const ids: string[] = [];

beforeAll(async () => {
  requireTestDatabaseUrl();
  for (const nome of ["a.svg", "B.SVG", "c.png"]) {
    const row = await prisma.clientLogo.create({
      data: {
        tenantId: TENANT,
        nome: "fixture",
        logoPath: `site/logos-clientes/${nome}`,
      },
    });
    ids.push(row.id);
  }
});

afterAll(async () => {
  await prisma.clientLogo.deleteMany({ where: { tenantId: TENANT } });
});

describe("auditoria-logos-svg.sql", () => {
  it("tem as duas consultas rotuladas", () => {
    expect(consultas.map((c) => c.label)).toEqual(["Q01", "Q02"]);
  });

  it("Q01 acha só os SVG (qualquer caixa) e não devolve nome nem caminho", async () => {
    const rows = (await rodar("Q01")).filter((r) => r.tenantId === TENANT);
    expect(rows).toHaveLength(2);
    expect(Object.keys(rows[0]).sort()).toEqual([
      "active",
      "createdAt",
      "id",
      "space",
      "tenantId",
      "updatedAt",
    ]);
  });

  it("Q02 roda e é de leitura", async () => {
    await expect(rodar("Q02")).resolves.toBeInstanceOf(Array);
  });

  it("o arquivo não escreve nada", () => {
    const sql = consultas.map((c) => c.sql).join("\n");
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE)\b/i);
  });
});
