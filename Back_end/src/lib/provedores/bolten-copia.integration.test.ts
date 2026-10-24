/**
 * Cópia BoltenProjectAction → ProviderOperation (5B.1.1) e paridade, contra o
 * Postgres de teste. Tenant isolado por teste; nenhuma chamada externa.
 *
 * O golden do Bolten é reexecutado com as ações de desligamento nas DUAS
 * filas (cópia) e só na genérica (depois do cutover): os centavos têm de ser
 * os mesmos — a união deduplicada nunca conta um dia OFF duas vezes.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { getCompetenceReport } from "@backend/lib/external-addons/bolten-cost-accrual-repository";
import { getBoltenMarginReport } from "@backend/lib/external-addons/bolten-margin-repository";
import {
  executarCicloGolden,
  GOLDEN_APURACAO,
  GOLDEN_CLOSE_NOW,
  GOLDEN_COMPETENCE,
  GOLDEN_OFF_FROM,
  GOLDEN_OFF_UNTIL,
  GOLDEN_TZ,
  goldenConciliado,
  limparCenariosGolden,
  linhasGravadas,
  montarCenarioGolden,
  type BoltenGoldenScenario,
} from "@backend/lib/external-addons/testing/bolten-golden";
import { buildBoltenParityReport, copyBoltenActions } from "./bolten-copia";
import { setEnabledProviderPlatformsForTest } from "./flag";
import { setLegacyQueueModeForTest } from "./legacy-queue";
import { listProviderOffPeriods } from "./off-periods";
import { confirmProviderOperation, listProviderOperations } from "./operacao";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const tenants: string[] = [];
const opts = { now: GOLDEN_CLOSE_NOW, timeZone: GOLDEN_TZ };

beforeAll(() => requireTestDatabaseUrl());

afterEach(async () => {
  setLegacyQueueModeForTest("BOLTEN", undefined);
  setEnabledProviderPlatformsForTest(undefined);
  await limparCenariosGolden(tenants);
  tenants.length = 0;
});

/** Uma pendência legada aberta da Beta (desativar), sequence 1. */
async function pendenciaBeta(s: BoltenGoldenScenario) {
  return prisma.boltenProjectAction.create({
    data: {
      tenantId: s.tenantId,
      space: s.scope.space,
      clientId: s.beta.clientId,
      dealId: `deal-${randomUUID()}`,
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
}

const run = (s: BoltenGoldenScenario, dryRun: boolean) =>
  copyBoltenActions({ ...s.scope, dryRun });

const copias = (s: BoltenGoldenScenario) =>
  prisma.providerOperation.findMany({
    where: { tenantId: s.tenantId, platform: "BOLTEN" },
    orderBy: [{ clientId: "asc" }, { sequence: "asc" }],
  });

describe("cópia da fila legada", () => {
  it("dry-run não grava; a cópia mapeia tipo, motivo, modo e chave", async () => {
    const s = await montarCenarioGolden(tenants);
    await pendenciaBeta(s);
    const legacyBefore = await prisma.boltenProjectAction.findMany({
      where: { tenantId: s.tenantId },
      orderBy: { id: "asc" },
    });

    const dry = await run(s, true);
    expect(dry).toMatchObject({
      dryRun: true,
      clients: 2,
      legacy: 3,
      created: 3,
      updated: 0,
      unchanged: 0,
      conflicts: [],
    });
    expect(await copias(s)).toEqual([]);

    const real = await run(s, false);
    expect(real).toMatchObject({ dryRun: false, created: 3, conflicts: [] });
    const ops = await copias(s);
    expect(
      ops
        .map((o) => [
          o.clientId === s.alfa.clientId ? "Alfa" : "Beta",
          o.sequence,
          o.kind,
          o.status,
          o.executionMode,
          o.externalRef,
          o.dedupKey,
        ])
        .sort((a, b) => `${a[0]}${a[1]}`.localeCompare(`${b[0]}${b[1]}`)),
    ).toEqual([
      [
        "Alfa",
        1,
        "SUSPEND",
        "APPLIED",
        "MANUAL",
        s.alfa.projectId,
        `BOLTEN:${s.alfa.clientId}:1`,
      ],
      [
        "Alfa",
        2,
        "REACTIVATE",
        "APPLIED",
        "MANUAL",
        s.alfa.projectId,
        `BOLTEN:${s.alfa.clientId}:2`,
      ],
      [
        "Beta",
        1,
        "SUSPEND",
        "PENDING",
        "MANUAL",
        s.beta.projectId,
        `BOLTEN:${s.beta.clientId}:1`,
      ],
    ]);
    const [suspend] = ops.filter(
      (o) => o.kind === "SUSPEND" && o.status === "APPLIED",
    );
    expect(suspend.appliedAt).toEqual(GOLDEN_OFF_FROM);
    expect(suspend.confirmedAt).toEqual(GOLDEN_OFF_FROM);

    // A tabela antiga nunca é tocada.
    expect(
      await prisma.boltenProjectAction.findMany({
        where: { tenantId: s.tenantId },
        orderBy: { id: "asc" },
      }),
    ).toEqual(legacyBefore);
  });

  it("é idempotente e acompanha a legada só para a frente", async () => {
    const s = await montarCenarioGolden(tenants);
    const pending = await pendenciaBeta(s);
    await run(s, false);
    expect(await run(s, false)).toMatchObject({
      created: 0,
      updated: 0,
      unchanged: 3,
      conflicts: [],
    });

    // O operador confirma na fila legada → a cópia acompanha.
    await prisma.boltenProjectAction.update({
      where: { id: pending.id },
      data: {
        status: "APPLIED",
        appliedAt: new Date("2026-10-29T12:00:00Z"),
        confirmedAt: new Date("2026-10-29T12:05:00Z"),
        note: "feito",
      },
    });
    expect(await run(s, true)).toMatchObject({ updated: 1, conflicts: [] });
    expect(await run(s, false)).toMatchObject({ updated: 1, conflicts: [] });
    const beta = (await copias(s)).find((o) => o.clientId === s.beta.clientId)!;
    expect(beta).toMatchObject({
      status: "APPLIED",
      appliedAt: new Date("2026-10-29T12:00:00Z"),
      note: "feito",
    });
  });

  it("nunca sobrescreve: chave de outra ação, cópia resolvida diferente ou pendência ocupada viram conflito", async () => {
    const s = await montarCenarioGolden(tenants);
    await pendenciaBeta(s);
    // Outra operação ocupando a chave da ação 2 da Alfa.
    await prisma.providerOperation.create({
      data: {
        tenantId: s.tenantId,
        space: s.scope.space,
        clientId: s.alfa.clientId,
        platform: "BOLTEN",
        externalRef: s.alfa.projectId,
        kind: "SUSPEND",
        executionMode: "MANUAL",
        status: "APPLIED",
        sequence: 2,
        requestedAt: new Date("2026-10-25T12:00:00Z"),
        reason: "SUSPENDED",
        dedupKey: `BOLTEN:${s.alfa.clientId}:2`,
        appliedAt: new Date("2026-10-25T12:00:00Z"),
        confirmedAt: new Date("2026-10-25T12:00:00Z"),
      },
    });
    // Pendência genérica do Beta (nascida fora da cópia) ocupa o lugar.
    await prisma.providerOperation.create({
      data: {
        tenantId: s.tenantId,
        space: s.scope.space,
        clientId: s.beta.clientId,
        platform: "BOLTEN",
        externalRef: s.beta.projectId,
        kind: "SUSPEND",
        executionMode: "MANUAL",
        status: "PENDING",
        sequence: 7,
        requestedAt: new Date("2026-10-27T12:00:00Z"),
        reason: "SUSPENDED",
        dedupKey: `BOLTEN:${s.beta.clientId}:7`,
      },
    });
    const report = await run(s, false);
    expect(report.created).toBe(1); // só a ação 1 da Alfa
    expect(report.conflicts.map((c) => [c.sequence, c.reason]).sort()).toEqual([
      [1, "PENDING_CONFLICT"],
      [2, "DEDUP_COLLISION"],
    ]);
    // A operação que já estava lá não foi mexida.
    const intact = await prisma.providerOperation.findFirstOrThrow({
      where: { tenantId: s.tenantId, dedupKey: `BOLTEN:${s.alfa.clientId}:2` },
    });
    expect(intact.kind).toBe("SUSPEND");

    const parity = await buildBoltenParityReport(s.scope);
    expect(parity.missing.map((m) => m.sequence).sort()).toEqual([1]);
    expect(parity.mismatched.map((m) => m.sequence)).toEqual([2]);
    expect(parity.native.map((n) => n.sequence)).toEqual([7]);
  });

  it("paridade completa depois da cópia: nada faltando, nada diferente, dias OFF iguais", async () => {
    const s = await montarCenarioGolden(tenants);
    await pendenciaBeta(s);
    const before = await buildBoltenParityReport(s.scope);
    expect(before.missing).toHaveLength(3);
    await run(s, false);
    expect(await buildBoltenParityReport(s.scope)).toEqual({
      legacy: 3,
      copies: 3,
      missing: [],
      mismatched: [],
      native: [],
      pending: { legacy: 1, framework: 1 },
      offPeriodsDivergent: [],
    });
  });
});

describe("tela genérica × cópias", () => {
  it("fora do modo framework as cópias não aparecem nem são confirmáveis; no cutover, sim", async () => {
    const s = await montarCenarioGolden(tenants);
    await pendenciaBeta(s);
    await run(s, false);
    const pending = (await copias(s)).find((o) => o.status === "PENDING")!;

    for (const mode of ["legacy", "shadow"]) {
      setLegacyQueueModeForTest("BOLTEN", mode);
      setEnabledProviderPlatformsForTest(["BOLTEN"]);
      const list = await listProviderOperations(s.scope, {
        view: "pending",
        page: 1,
      });
      expect(list.items).toEqual([]);
      expect(list.pendingTotal).toBe(0);
      await expect(
        confirmProviderOperation({
          tenantId: s.tenantId,
          space: s.scope.space,
          operationId: pending.id,
          userId: "user-teste",
          note: null,
        }),
      ).rejects.toThrow(/fila própria/);
    }

    setLegacyQueueModeForTest("BOLTEN", "framework");
    const list = await listProviderOperations(s.scope, {
      view: "pending",
      page: 1,
    });
    expect(list.items.map((i) => i.id)).toEqual([pending.id]);
    expect(list.enabledPlatforms).toContain("BOLTEN");
  });
});

describe("dias OFF e golden com as duas filas", () => {
  for (const where of ["both", "framework"] as const) {
    it(`ações em ${where === "both" ? "ambas as filas (cópia)" : "só na fila genérica"}: mesmos centavos do golden`, async () => {
      const s = await montarCenarioGolden(tenants, { offActionsIn: where });
      expect(
        await listProviderOffPeriods(
          { ...s.scope, clientId: s.alfa.clientId },
          "BOLTEN",
        ),
      ).toEqual([
        {
          externalRef: s.alfa.projectId,
          offFrom: GOLDEN_OFF_FROM,
          offUntil: GOLDEN_OFF_UNTIL,
        },
      ]);

      const live = await getCompetenceReport(s.scope, GOLDEN_COMPETENCE, opts);
      expect(
        live.lines
          .map((l) => [
            l.clientName,
            l.featureKey,
            l.unitDays,
            l.activeDays,
            l.offDays,
            l.forecastAmount,
          ])
          .sort(),
      ).toEqual(
        GOLDEN_APURACAO.map((l) => [
          l.cliente,
          l.featureKey,
          l.unitDays,
          l.activeDays,
          l.offDays,
          l.forecastAmount,
        ]).sort(),
      );
      await executarCicloGolden(s);
      expect(await linhasGravadas(s.tenantId)).toEqual(goldenConciliado());
      const margin = await getBoltenMarginReport(
        s.scope,
        GOLDEN_COMPETENCE,
        {},
        opts,
      );
      expect(margin.totals).toMatchObject({
        boltenForecast: 127.1,
        boltenReal: 150,
        marginEstimated: 632.9,
        marginRealized: 310,
      });
    });
  }
});
