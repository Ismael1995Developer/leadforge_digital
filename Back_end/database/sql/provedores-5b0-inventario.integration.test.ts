/**
 * O SQL do inventário 5B.0 contra um Postgres real de TESTE (`_test`/`_ci`) —
 * nunca contra dado de produção.
 *
 * Prova o que o teste estático não prova: que TODA consulta roda (tabelas,
 * colunas e sintaxe certas) e que as principais respondem o que dizem
 * responder, sobre o cenário golden do Bolten (desligado de 10/10 a 20/10) e
 * uma pendência aberta. Cada consulta roda em transação `READ ONLY`, como no
 * arquivo; o cenário é gravado FORA dela, num tenant isolado, e removido no fim.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npx vitest run Back_end/database/sql/provedores-5b0-inventario.integration
 */

import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../test/guard-database";
import {
  GOLDEN_OFF_FROM,
  GOLDEN_OFF_UNTIL,
  limparCenariosGolden,
  montarCenarioGolden,
  type BoltenGoldenScenario,
} from "@backend/lib/external-addons/testing/bolten-golden";
import { readSqlStatements } from "./statements";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ARQUIVO = join(
  process.cwd(),
  "Back_end/database/sql/provedores-5b0-inventario.sql",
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

const tenants: string[] = [];
let s: BoltenGoldenScenario;

beforeAll(async () => {
  requireTestDatabaseUrl();
  s = await montarCenarioGolden(tenants);
  // Pendência aberta da Beta (vai para a cópia junto).
  await prisma.boltenProjectAction.create({
    data: {
      tenantId: s.tenantId,
      space: s.scope.space,
      clientId: s.beta.clientId,
      dealId: "deal-inventario",
      integrationId: s.beta.integrationId,
      externalProjectId: s.beta.projectId,
      action: "DEACTIVATE_PROJECT",
      status: "PENDING",
      sequence: 1,
      requestedAt: new Date("2026-10-28T12:00:00Z"),
      reason: "SUSPENDED",
      dedupKey: `${s.beta.clientId}:1`,
    },
  });
});

afterAll(async () => {
  await limparCenariosGolden(tenants);
});

const doTenant = (rows: Linha[]) =>
  rows.filter((row) => row.tenantId === s.tenantId);

describe("provedores-5b0-inventario.sql no banco de teste", () => {
  it("toda consulta roda em transação somente leitura", async () => {
    for (const c of consultas) {
      await expect(
        rodar(c.label as string),
        c.label ?? "",
      ).resolves.toBeInstanceOf(Array);
    }
  });

  it("Q02: ações por status do tenant", async () => {
    const rows = doTenant(await rodar("Q02"));
    const porStatus = Object.fromEntries(
      rows.map((r) => [r.status, Number(r.acoes)]),
    );
    expect(porStatus).toEqual({ APPLIED: 2, PENDING: 1 });
  });

  it("Q05/Q06: a pendência aparece e a invariante (uma por cliente) vale", async () => {
    const pendentes = doTenant(await rodar("Q05"));
    expect(pendentes).toHaveLength(1);
    expect(pendentes[0]).toMatchObject({
      clientId: s.beta.clientId,
      action: "DEACTIVATE_PROJECT",
    });
    expect(doTenant(await rodar("Q06"))).toEqual([]);
  });

  it("Q08: reconstrói o período OFF do golden", async () => {
    const periodos = doTenant(await rodar("Q08"));
    expect(periodos).toHaveLength(1);
    expect(periodos[0]).toMatchObject({
      clientId: s.alfa.clientId,
      integrationId: s.alfa.integrationId,
      desligado_desde: GOLDEN_OFF_FROM,
      desligado_ate: GOLDEN_OFF_UNTIL,
    });
    expect(Number(periodos[0].dias)).toBe(10);
  });

  it("Q09: linha do tempo do golden está em ordem", async () => {
    expect(doTenant(await rodar("Q09"))).toEqual([]);
  });

  it("Q11: antes da cópia nada foi copiado e nada colide", async () => {
    const [geral] = await rodar("Q11");
    // Q11 é global (todos os tenants do banco de teste): o tenant isolado só
    // garante que há legadas a copiar; as colisões do banco inteiro são zero.
    expect(Number(geral.legadas)).toBeGreaterThanOrEqual(3);
    expect(Number(geral.colisoes)).toBe(0);
  });
});
