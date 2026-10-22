/**
 * O SQL de `auditoria-recorrencia-duplicada.sql` contra um Postgres real de TESTE
 * (`_test`/`_ci`) — nunca contra dado de produção.
 *
 * Prova que toda consulta roda (tabela e coluna certas), que é de leitura
 * (a transação READ ONLY recusa escrita) e que a Q01 acha a duplicata e não
 * confunde série sem duplicata.
 *
 * Como rodar localmente:
 *   node scripts/run-with-test-env.mjs vitest run scripts/sql/auditoria-recorrencia-duplicada.integration
 */

import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@/lib/prisma";
import { requireTestDatabaseUrl } from "../../test/guard-database";
import { readSqlStatements } from "./statements";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ARQUIVO = join(
  process.cwd(),
  "scripts/sql/auditoria-recorrencia-duplicada.sql",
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

const TENANT = `test-auditoria-${randomUUID()}`;
const grupoDuplicado = randomUUID();
const grupoLimpo = randomUUID();

function fatura(group: string, dueDate: string) {
  return {
    tenantId: TENANT,
    space: "particular",
    type: "PAYABLE" as const,
    description: "serie de teste",
    amount: "50.00",
    dueDate: new Date(`${dueDate}T00:00:00.000Z`),
    recurring: true,
    recurringGroupId: group,
  };
}

beforeAll(async () => {
  requireTestDatabaseUrl();
  await prisma.invoice.createMany({
    data: [
      fatura(grupoDuplicado, "2026-02-10"),
      fatura(grupoDuplicado, "2026-02-10"),
      fatura(grupoDuplicado, "2026-03-10"),
      fatura(grupoLimpo, "2026-02-10"),
      fatura(grupoLimpo, "2026-03-10"),
    ],
  });
});

afterAll(async () => {
  await prisma.invoice.deleteMany({ where: { tenantId: TENANT } });
});

describe("auditoria-recorrencia-duplicada.sql", () => {
  it("tem as duas consultas rotuladas", () => {
    expect(consultas.map((c) => c.label)).toEqual(["Q01", "Q02"]);
  });

  it("Q01 acha só a competência duplicada", async () => {
    const rows = (await rodar("Q01")).filter((r) => r.tenantId === TENANT);
    expect(rows).toHaveLength(1);
    expect(rows[0].recurringGroupId).toBe(grupoDuplicado);
    expect(Number(rows[0].qtd)).toBe(2);
  });

  it("Q02 soma o excedente do custo operacional", async () => {
    const rows = (await rodar("Q02")).filter((r) => r.tenantId === TENANT);
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].lancamentos_a_mais)).toBe(1);
    expect(Number(rows[0].valor_a_mais)).toBe(50);
  });

  it("o arquivo não escreve nada", () => {
    const sql = consultas.map((c) => c.sql).join("\n");
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE)\b/i);
  });
});
