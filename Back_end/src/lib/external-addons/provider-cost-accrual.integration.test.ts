/**
 * Apuração por PROVIDER (5B.2.3/5B.2.4) contra o Postgres de teste, com um
 * provider FIXTURE (chave GOOGLE_ADS, sem nada a ver com o Google): assinatura
 * com teto de capacidade, dia desligado cobrado, teste grátis e custo real por
 * assinatura já existente no Financeiro.
 *
 * Também prova a separação: as linhas de outro provider na mesma competência
 * não mexem num centavo do Bolten (golden) — nem na apuração, nem na margem.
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
import { BadRequestError, ConflictError } from "@backend/lib/api-errors";
import {
  BOLTEN_PROVIDER_DEFINITION,
  createProviderRegistry,
  setProviderRegistryForTest,
} from "@backend/lib/provedores/registry";
import type { ProviderDefinition } from "@backend/lib/provedores/types";
import {
  closeProviderCompetence,
  getCompetenceReport,
  getProviderCompetenceReport,
  reconcileProviderCompetence,
} from "./bolten-cost-accrual-repository";
import { getBoltenMarginReport } from "./bolten-margin-repository";
import {
  executarCicloGolden,
  GOLDEN_APURACAO,
  GOLDEN_CLOSE_NOW,
  GOLDEN_COMPETENCE,
  GOLDEN_TZ,
  goldenConciliado,
  limparCenariosGolden,
  linhasGravadas,
  montarCenarioGolden,
  type BoltenGoldenScenario,
} from "./testing/bolten-golden";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const FIXTURE: ProviderDefinition = {
  key: "GOOGLE_ADS",
  displayName: "Software Assinatura",
  capabilities: {},
  boundBaseline: "ON",
  cancelFallback: "NONE",
  manualInstructions: {},
  cost: {
    offDaysBillable: true,
    realCost: { kind: "SUBSCRIPTION", toolName: "Assinatura Fixture" },
  },
};
const SEM_PERFIL: ProviderDefinition = {
  ...FIXTURE,
  key: "META_ADS",
  cost: undefined,
};

const tenants: string[] = [];
const opts = { now: GOLDEN_CLOSE_NOW, timeZone: GOLDEN_TZ };

beforeAll(() => {
  requireTestDatabaseUrl();
});

afterEach(async () => {
  setProviderRegistryForTest(undefined);
  await prisma.deal.deleteMany({ where: { tenantId: { in: tenants } } });
  await limparCenariosGolden(tenants);
  tenants.length = 0;
});

function usarRegistryFixture() {
  setProviderRegistryForTest(
    createProviderRegistry([BOLTEN_PROVIDER_DEFINITION, FIXTURE, SEM_PERFIL]),
  );
}

/**
 * Sobre o cenário golden: assinatura do fixture (US$ 49 × 3,00 = R$ 147,00
 * para 30 canais → R$ 4,90 por canal).
 *  - Alfa: 3 canais o mês todo; conta DESLIGADA de 10 a 20 — e o dia
 *    desligado conta (offDaysBillable) → 4,90 × 3 × 31 ÷ 31 = 14,70;
 *  - Beta: só TESTE GRÁTIS de 01 a 07 (2 canais, add-on congelado na compra),
 *    sem entitlement → 4,90 × 14 ÷ 31 = 2,21, marcado como teste;
 *  - capacidade ociosa: 147,00 − 16,91 = 130,09 (do provider, sem cliente).
 */
async function comAssinaturaFixture(s: BoltenGoldenScenario) {
  const addon = await prisma.externalAddon.create({
    data: {
      tenantId: s.tenantId,
      space: s.scope.space,
      internalName: "Fixture",
      commercialName: "Publicação fixture",
      slug: `fixture-${randomUUID()}`,
      provider: "GOOGLE_ADS",
      featureKey: "fixture.channels",
      active: true,
      costAmount: 49,
      costCurrency: "USD",
      exchangeRateToBRL: 3,
      costBillingMode: "MONTHLY_FIXED_WITH_CAPACITY",
      capacityUnits: 30,
      capacityUnit: "CHANNEL",
      targetMarginPercent: 30,
      suggestedPrice: 10,
    },
  });
  const contract = await prisma.contract.findFirstOrThrow({
    where: { tenantId: s.tenantId, clientId: s.alfa.clientId },
  });
  await prisma.clientFeatureEntitlement.create({
    data: {
      tenantId: s.tenantId,
      space: s.scope.space,
      clientId: s.alfa.clientId,
      externalAddonId: addon.id,
      featureKey: addon.featureKey,
      sourceType: "SERVICE",
      sourceId: randomUUID(),
      contractId: contract.id,
      quantity: 3,
      startedAt: new Date("2026-08-01T12:00:00Z"),
    },
  });
  for (const clientId of [s.alfa.clientId, s.beta.clientId]) {
    const link = await prisma.clientIntegration.create({
      data: {
        tenantId: s.tenantId,
        space: s.scope.space,
        clientId,
        platform: "GOOGLE_ADS",
        externalId: `acc-${randomUUID()}`,
        status: "CONNECTED",
      },
    });
    await prisma.clientIntegration.update({
      where: { id: link.id },
      data: { createdAt: new Date("2026-08-01T12:00:00Z") },
    });
    if (clientId === s.alfa.clientId) {
      for (const [sequence, kind, at] of [
        [1, "SUSPEND", "2026-10-10T15:00:00Z"],
        [2, "REACTIVATE", "2026-10-20T15:00:00Z"],
      ] as const) {
        await prisma.providerOperation.create({
          data: {
            tenantId: s.tenantId,
            space: s.scope.space,
            clientId,
            platform: "GOOGLE_ADS",
            integrationId: link.id,
            externalRef: link.externalId,
            kind,
            executionMode: "MANUAL",
            status: "APPLIED",
            sequence,
            requestedAt: new Date(at),
            reason: kind === "SUSPEND" ? "SUSPENDED" : "ACTIVE",
            dedupKey: `GOOGLE_ADS:${clientId}:${sequence}`,
            appliedAt: new Date(at),
            confirmedAt: new Date(at),
          },
        });
      }
    }
  }
  await prisma.deal.create({
    data: {
      tenantId: s.tenantId,
      space: s.scope.space,
      title: "Teste grátis Beta",
      clientId: s.beta.clientId,
      trialStartedAt: new Date("2026-10-01T12:00:00Z"),
      trialEndsAt: new Date("2026-10-08T12:00:00Z"),
      metadata: {
        purchase: {
          addons: [
            {
              externalAddonId: addon.id,
              commercialName: "Publicação fixture",
              featureKey: "fixture.channels",
              sourceType: "DIRECT",
              sourceId: "pacote",
              saleMode: "OPTIONAL",
              quantity: 2,
              saleBillingPeriod: "MONTHLY",
            },
          ],
        },
      },
    },
  });
  const tool = await prisma.tool.create({
    data: {
      tenantId: s.tenantId,
      space: s.scope.space,
      name: "Assinatura Fixture",
      cost: 147,
      cycle: "MONTHLY",
    },
  });
  return { addon, tool };
}

async function contaDaAssinatura(
  s: BoltenGoldenScenario,
  toolId: string,
  status: "PAID" | "PENDING",
  amount = 150,
) {
  return prisma.invoice.create({
    data: {
      tenantId: s.tenantId,
      space: s.scope.space,
      type: "PAYABLE",
      description: "Assinatura Fixture — outubro",
      amount,
      ...(status === "PAID"
        ? { paidAmount: amount, paidAt: new Date("2026-10-15T12:00:00Z") }
        : {}),
      status,
      dueDate: new Date("2026-10-15T12:00:00Z"),
      toolId,
    },
  });
}

describe("apuração por provider", () => {
  it("provider sem perfil (ou fora do registry): 'custo não configurado', nunca zero", async () => {
    usarRegistryFixture();
    const s = await montarCenarioGolden(tenants);
    for (const provider of ["META_ADS", "UMAMI"]) {
      await expect(
        closeProviderCompetence(s.scope, provider, GOLDEN_COMPETENCE, opts),
      ).rejects.toThrow(BadRequestError);
      await expect(
        getProviderCompetenceReport(s.scope, provider, GOLDEN_COMPETENCE, opts),
      ).rejects.toThrow(/Custo não configurado/);
    }
  });

  it("capacidade usada por cliente, ociosa como overhead, dia OFF cobrado e teste marcado", async () => {
    usarRegistryFixture();
    const s = await montarCenarioGolden(tenants);
    await comAssinaturaFixture(s);

    const live = await getProviderCompetenceReport(
      s.scope,
      "GOOGLE_ADS",
      GOLDEN_COMPETENCE,
      opts,
    );
    expect(live.status).toBe("EM_ANDAMENTO");
    expect(
      live.lines.map((l) => [
        l.clientName,
        l.unitDays,
        l.activeDays,
        l.offDays,
        l.forecastAmount,
      ]),
    ).toEqual([
      ["Alfa", 93, 31, 10, 14.7],
      ["Beta", 14, 7, 0, 2.21],
    ]);
    expect(live.overheadBRL).toBe(130.09);
    expect(Object.values(live.trialDaysByLine)).toEqual([7]);

    const closed = await closeProviderCompetence(
      s.scope,
      "GOOGLE_ADS",
      GOLDEN_COMPETENCE,
      opts,
    );
    expect(closed).toMatchObject({
      status: "FECHADO",
      lines: 2,
      forecastTotalBRL: 16.91,
      // Assinatura: a conta já existe no Financeiro — nunca se lança outra.
      payableInvoiceId: null,
    });
    const rows = await prisma.externalAddonCostAccrual.findMany({
      where: { tenantId: s.tenantId, provider: "GOOGLE_ADS" },
    });
    expect(
      rows.map((r) => [r.capacityUnitsSnapshot, r.lockedAt !== null]),
    ).toEqual([
      [30, true],
      [30, true],
    ]);
    expect(
      await prisma.invoice.count({
        where: {
          tenantId: s.tenantId,
          type: "PAYABLE",
          toolId: { not: null },
          description: { contains: "competência" },
        },
      }),
    ).toBe(0);
    const event = await prisma.commercialFlowEvent.findFirstOrThrow({
      where: { tenantId: s.tenantId, type: "provider.cost_competence_closed" },
    });
    expect(event.metadata).toMatchObject({
      provider: "GOOGLE_ADS",
      forecastCents: 1691,
      overheadCents: 13009,
      trial: [{ clientId: s.beta.clientId, trialDays: 7, trialCents: 221 }],
    });
  });

  it("conciliação com a assinatura: rateio com a ociosidade do provider e conta presa à competência", async () => {
    usarRegistryFixture();
    const s = await montarCenarioGolden(tenants);
    const { tool } = await comAssinaturaFixture(s);
    await closeProviderCompetence(
      s.scope,
      "GOOGLE_ADS",
      GOLDEN_COMPETENCE,
      opts,
    );

    // Sem informar a conta, não há o que conciliar.
    await expect(
      reconcileProviderCompetence(s.scope, "GOOGLE_ADS", GOLDEN_COMPETENCE),
    ).rejects.toThrow(ConflictError);
    // Conta de outra ferramenta é recusada.
    const outra = await prisma.tool.create({
      data: {
        tenantId: s.tenantId,
        space: s.scope.space,
        name: "Aluguel",
        cost: 1,
        cycle: "MONTHLY",
      },
    });
    const errada = await contaDaAssinatura(s, outra.id, "PAID");
    await expect(
      reconcileProviderCompetence(s.scope, "GOOGLE_ADS", GOLDEN_COMPETENCE, {
        payableInvoiceId: errada.id,
      }),
    ).rejects.toThrow(BadRequestError);
    // Ainda não paga: 409.
    const pendente = await contaDaAssinatura(s, tool.id, "PENDING");
    await expect(
      reconcileProviderCompetence(s.scope, "GOOGLE_ADS", GOLDEN_COMPETENCE, {
        payableInvoiceId: pendente.id,
      }),
    ).rejects.toThrow(ConflictError);

    // Paga R$ 150,00: pesos 1470 (Alfa), 221 (Beta), 13009 (ocioso) → Σ 14700.
    // pisos 1500, 225, 13274 = 14999; sobra 1 → maior resto (Beta) → 2,26.
    const paga = await contaDaAssinatura(s, tool.id, "PAID");
    const result = await reconcileProviderCompetence(
      s.scope,
      "GOOGLE_ADS",
      GOLDEN_COMPETENCE,
      { payableInvoiceId: paga.id, now: new Date("2026-11-11T12:00:00Z") },
    );
    expect(result).toMatchObject({
      alreadyReconciled: false,
      realTotalBRL: 150,
    });
    const rows = await prisma.externalAddonCostAccrual.findMany({
      where: { tenantId: s.tenantId, provider: "GOOGLE_ADS" },
      include: { client: { select: { companyName: true } } },
    });
    expect(
      rows
        .map((r) => [
          r.client.companyName,
          Number(r.realAmount),
          r.realPayableInvoiceId,
        ])
        .sort(),
    ).toEqual([
      ["Alfa", 15, paga.id],
      ["Beta", 2.26, paga.id],
    ]);
    const report = await getProviderCompetenceReport(
      s.scope,
      "GOOGLE_ADS",
      GOLDEN_COMPETENCE,
      opts,
    );
    expect(report.status).toBe("CONCILIADO");

    // Conciliada é imutável; a mesma conta não concilia outra competência.
    const again = await reconcileProviderCompetence(
      s.scope,
      "GOOGLE_ADS",
      GOLDEN_COMPETENCE,
      { payableInvoiceId: paga.id },
    );
    expect(again.alreadyReconciled).toBe(true);
    await prisma.externalAddonCostAccrual.create({
      data: {
        tenantId: s.tenantId,
        space: s.scope.space,
        competence: "2026-09",
        clientId: s.alfa.clientId,
        externalAddonId: rows[0].externalAddonId,
        provider: "GOOGLE_ADS",
        featureKey: "fixture.channels",
        billingMode: "MONTHLY_FIXED_WITH_CAPACITY",
        unitDays: 90,
        activeDays: 30,
        offDays: 0,
        daysInMonth: 30,
        unitCostSnapshot: 4.9,
        capacityUnitsSnapshot: 30,
        forecastAmount: 14.7,
        lockedAt: new Date("2026-10-01T12:00:00Z"),
      },
    });
    await expect(
      reconcileProviderCompetence(s.scope, "GOOGLE_ADS", "2026-09", {
        payableInvoiceId: paga.id,
      }),
    ).rejects.toThrow(/já concilia outra competência/);
  });

  it("outro provider na mesma competência não muda um centavo do Bolten (apuração e margem)", async () => {
    usarRegistryFixture();
    const s = await montarCenarioGolden(tenants);
    const { tool } = await comAssinaturaFixture(s);
    await closeProviderCompetence(
      s.scope,
      "GOOGLE_ADS",
      GOLDEN_COMPETENCE,
      opts,
    );
    const paga = await contaDaAssinatura(s, tool.id, "PAID");
    await reconcileProviderCompetence(
      s.scope,
      "GOOGLE_ADS",
      GOLDEN_COMPETENCE,
      {
        payableInvoiceId: paga.id,
      },
    );

    const live = await getCompetenceReport(s.scope, GOLDEN_COMPETENCE, opts);
    expect(live.status).toBe("EM_ANDAMENTO");
    expect(
      live.lines.map((l) => [l.clientName, l.featureKey, l.forecastAmount]),
    ).toEqual(
      GOLDEN_APURACAO.map((l) => [l.cliente, l.featureKey, l.forecastAmount]),
    );

    await executarCicloGolden(s);
    expect(
      (await linhasGravadas(s.tenantId)).filter((l) =>
        l.featureKey.startsWith("bolten."),
      ),
    ).toEqual(goldenConciliado());
    const margin = await getBoltenMarginReport(
      s.scope,
      GOLDEN_COMPETENCE,
      {},
      opts,
    );
    expect(margin.totals).toMatchObject({
      boltenForecast: 127.1,
      boltenReal: 150,
      otherCostsExpected: 40,
      marginEstimated: 632.9,
      marginRealized: 310,
    });
  });
});
