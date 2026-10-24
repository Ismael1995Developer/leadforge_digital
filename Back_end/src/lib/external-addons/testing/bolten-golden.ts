/**
 * Cenário GOLDEN do custo Bolten (5B.0) — fixture de TESTE, nunca importada
 * por código de produção.
 *
 * Um cenário fixo (outubro/2026, 31 dias, fuso America/Sao_Paulo) e os
 * números que o 4D produz para ele HOJE, como literais conferidos à mão. É
 * reaproveitado pelos testes da cópia, do shadow e do cutover (5B.1): o
 * mesmo cenário, com as ações em outra fila, tem de dar os mesmos centavos.
 *
 *  - Alfa: vínculo desde agosto (ESTIMADO: sem evento), CRM × 3 usuários e
 *    Agente de IA por duas origens (conta uma vez). Projeto DESLIGADO de 10/10
 *    a 20/10 (dias 10..19 = 10 dias OFF).
 *  - Beta: vinculada em 15/10 (evento LINKED, não estimado). Agente de IA desde
 *    05/10; CRM × 2 de 01/10 a 25/10 (exclusivo).
 *  - Gama: CRM × 1, SEM vínculo Bolten → nenhum custo.
 */

import { randomUUID } from "crypto";
import { prisma } from "@backend/lib/prisma";
import {
  closeBoltenCompetence,
  reconcileBoltenCompetence,
} from "../bolten-cost-accrual-repository";

export const GOLDEN_TZ = "America/Sao_Paulo";
export const GOLDEN_SPACE = "marketing";
export const GOLDEN_COMPETENCE = "2026-10";
export const GOLDEN_LIVE_NOW = new Date("2026-10-20T15:00:00Z");
export const GOLDEN_CLOSE_NOW = new Date("2026-11-01T12:00:00Z");
export const GOLDEN_OFF_FROM = new Date("2026-10-10T15:00:00Z");
export const GOLDEN_OFF_UNTIL = new Date("2026-10-20T15:00:00Z");

export interface BoltenGoldenScenario {
  tenantId: string;
  scope: { tenantId: string; space: string };
  alfa: { clientId: string; projectId: string; integrationId: string };
  beta: { clientId: string; projectId: string; integrationId: string };
  gamaClientId: string;
  crmAddonId: string;
  aiAddonId: string;
}

/** Remove tudo o que os cenários dos tenants informados gravaram. */
export async function limparCenariosGolden(tenantIds: string[]): Promise<void> {
  if (tenantIds.length === 0) return;
  const where = { tenantId: { in: tenantIds } };
  await prisma.providerOperation.deleteMany({ where });
  await prisma.boltenProjectAction.deleteMany({ where });
  await prisma.clientIntegrationLinkEvent.deleteMany({ where });
  await prisma.externalAddonCostAccrual.deleteMany({ where });
  await prisma.commercialFlowEvent.deleteMany({ where });
  await prisma.clientFeatureEntitlement.deleteMany({ where });
  await prisma.contract.deleteMany({ where });
  await prisma.clientIntegration.deleteMany({ where });
  await prisma.invoice.deleteMany({ where });
  await prisma.tool.deleteMany({ where });
  await prisma.client.deleteMany({ where });
  await prisma.externalAddon.deleteMany({ where });
}

export interface GoldenOptions {
  /**
   * Onde ficam as ações confirmadas do desligamento da Alfa:
   *  - `legacy` (padrão): só em `BoltenProjectAction` (o 4B de hoje);
   *  - `both`: na legada E copiadas para `ProviderOperation` (5B.1.1);
   *  - `framework`: só em `ProviderOperation` (operadas depois do cutover).
   */
  offActionsIn?: "legacy" | "both" | "framework";
}

export async function montarCenarioGolden(
  tenants: string[],
  options: GoldenOptions = {},
): Promise<BoltenGoldenScenario> {
  const tenantId = `t-5b0-${randomUUID()}`;
  tenants.push(tenantId);
  const scope = { tenantId, space: GOLDEN_SPACE };
  const SPACE = GOLDEN_SPACE;

  const addon = (featureKey: "bolten.crm" | "bolten.ai_agent") =>
    prisma.externalAddon.create({
      data: {
        tenantId,
        space: SPACE,
        internalName: featureKey,
        commercialName:
          featureKey === "bolten.crm" ? "CRM (por usuário)" : "Agente de IA",
        slug: `${featureKey.replace(".", "-")}-${randomUUID()}`,
        provider: "BOLTEN",
        featureKey,
        active: true,
        costAmount: featureKey === "bolten.crm" ? 20 : 60,
        costCurrency: "BRL",
        exchangeRateToBRL: 1,
        costBillingMode:
          featureKey === "bolten.crm"
            ? "PER_UNIT_MONTHLY"
            : "PER_CLIENT_MONTHLY",
        targetMarginPercent: 30,
        suggestedPrice: 100,
      },
    });
  const crm = await addon("bolten.crm");
  const ai = await addon("bolten.ai_agent");

  const cliente = async (name: string) => {
    const client = await prisma.client.create({
      data: { tenantId, space: SPACE, companyName: name },
    });
    const contract = await prisma.contract.create({
      data: {
        tenantId,
        space: SPACE,
        clientId: client.id,
        title: `Plano ${name}`,
        duration: "MONTHLY",
        startDate: new Date("2026-08-01T12:00:00Z"),
        endDate: new Date("2027-08-01T12:00:00Z"),
        content: "Contrato de teste",
        status: "SIGNED",
      },
    });
    return { client, contract };
  };
  const vincular = async (clientId: string, createdAt: Date) => {
    const projectId = `proj-${randomUUID()}`;
    const integration = await prisma.clientIntegration.create({
      data: {
        tenantId,
        space: SPACE,
        clientId,
        platform: "BOLTEN",
        externalId: projectId,
        status: "CONNECTED",
      },
    });
    await prisma.clientIntegration.update({
      where: { id: integration.id },
      data: { createdAt },
    });
    return { projectId, integrationId: integration.id };
  };
  const direito = (
    c: { client: { id: string }; contract: { id: string } },
    a: { id: string; featureKey: string },
    quantity: number,
    startedAt: Date,
    endedAt: Date | null = null,
  ) =>
    prisma.clientFeatureEntitlement.create({
      data: {
        tenantId,
        space: SPACE,
        clientId: c.client.id,
        externalAddonId: a.id,
        featureKey: a.featureKey,
        sourceType: "SERVICE",
        sourceId: randomUUID(),
        contractId: c.contract.id,
        quantity,
        active: endedAt === null,
        startedAt,
        endedAt,
        attributedMonthlyPrice: 100,
      },
    });

  const alfa = await cliente("Alfa");
  const alfaLink = await vincular(
    alfa.client.id,
    new Date("2026-08-01T12:00:00Z"),
  );
  await direito(alfa, crm, 3, new Date("2026-08-01T12:00:00Z"));
  await direito(alfa, ai, 1, new Date("2026-08-01T12:00:00Z"));
  await direito(alfa, ai, 1, new Date("2026-08-01T12:00:00Z"));

  const beta = await cliente("Beta");
  const betaLinkedAt = new Date("2026-10-15T15:00:00Z");
  const betaLink = await vincular(beta.client.id, betaLinkedAt);
  await prisma.clientIntegrationLinkEvent.create({
    data: {
      tenantId,
      space: SPACE,
      clientId: beta.client.id,
      platform: "BOLTEN",
      kind: "LINKED",
      externalId: betaLink.projectId,
      occurredAt: betaLinkedAt,
    },
  });
  await direito(beta, ai, 1, new Date("2026-10-05T12:00:00Z"));
  await direito(
    beta,
    crm,
    2,
    new Date("2026-10-01T12:00:00Z"),
    new Date("2026-10-25T12:00:00Z"),
  );

  const gama = await cliente("Gama");
  await direito(gama, crm, 1, new Date("2026-08-01T12:00:00Z"));

  // Desligado de 10/10 a 20/10 (ações confirmadas pelo operador).
  const where = options.offActionsIn ?? "legacy";
  const dealId = `deal-${randomUUID()}`;
  const acoes = [
    {
      sequence: 1,
      legacy: "DEACTIVATE_PROJECT",
      kind: "SUSPEND",
      at: GOLDEN_OFF_FROM,
    },
    {
      sequence: 2,
      legacy: "REACTIVATE_PROJECT",
      kind: "REACTIVATE",
      at: GOLDEN_OFF_UNTIL,
    },
  ] as const;
  for (const acao of acoes) {
    if (where !== "framework") {
      await prisma.boltenProjectAction.create({
        data: {
          tenantId,
          space: SPACE,
          clientId: alfa.client.id,
          dealId,
          integrationId: alfaLink.integrationId,
          externalProjectId: alfaLink.projectId,
          action: acao.legacy,
          status: "APPLIED",
          sequence: acao.sequence,
          requestedAt: acao.at,
          reason: acao.kind === "SUSPEND" ? "SUSPENDED" : "ACTIVE",
          dedupKey: `${alfa.client.id}:${acao.sequence}`,
          appliedAt: acao.at,
          confirmedAt: acao.at,
        },
      });
    }
    if (where !== "legacy") {
      await prisma.providerOperation.create({
        data: {
          tenantId,
          space: SPACE,
          clientId: alfa.client.id,
          dealId,
          platform: "BOLTEN",
          integrationId: alfaLink.integrationId,
          externalRef: alfaLink.projectId,
          kind: acao.kind,
          executionMode: "MANUAL",
          status: "APPLIED",
          sequence: acao.sequence,
          requestedAt: acao.at,
          reason: acao.kind === "SUSPEND" ? "SUSPENDED" : "ACTIVE",
          dedupKey: `BOLTEN:${alfa.client.id}:${acao.sequence}`,
          appliedAt: acao.at,
          confirmedAt: acao.at,
        },
      });
    }
  }

  // Receita da competência e um custo direto do cliente Alfa.
  await prisma.invoice.create({
    data: {
      tenantId,
      space: SPACE,
      clientId: alfa.client.id,
      type: "RECEIVABLE",
      description: "Mensalidade Alfa",
      amount: 500,
      paidAmount: 500,
      dueDate: new Date("2026-10-10T12:00:00Z"),
      status: "PAID",
      paidAt: new Date("2026-10-10T12:00:00Z"),
    },
  });
  await prisma.invoice.create({
    data: {
      tenantId,
      space: SPACE,
      clientId: beta.client.id,
      type: "RECEIVABLE",
      description: "Mensalidade Beta",
      amount: 300,
      dueDate: new Date("2026-10-20T12:00:00Z"),
      status: "PENDING",
    },
  });
  await prisma.invoice.create({
    data: {
      tenantId,
      space: SPACE,
      clientId: alfa.client.id,
      type: "PAYABLE",
      description: "Hospedagem Alfa",
      category: "Hospedagem",
      amount: 40,
      paidAmount: 40,
      dueDate: new Date("2026-10-15T12:00:00Z"),
      status: "PAID",
      paidAt: new Date("2026-10-15T12:00:00Z"),
      confidential: false,
    },
  });

  return {
    tenantId,
    scope,
    alfa: { clientId: alfa.client.id, ...alfaLink },
    beta: { clientId: beta.client.id, ...betaLink },
    gamaClientId: gama.client.id,
    crmAddonId: crm.id,
    aiAddonId: ai.id,
  };
}

export interface GoldenLine {
  cliente: string;
  featureKey: string;
  billingMode: string;
  unitDays: number;
  activeDays: number;
  offDays: number;
  daysInMonth: number;
  unitCostSnapshot: number;
  forecastAmount: number;
  linkEstimated: boolean;
}

/**
 * Apuração congelada esperada.
 *  Alfa CRM: 3 usuários × 21 dias ativos = 63 → 20 × 63 ÷ 31 = 40,645 → 40,65
 *  Alfa IA : 21 dias → 60 × 21 ÷ 31 = 40,645 → 40,65
 *  Beta CRM: vínculo 15..31 ∩ vigência 1..24 = 15..24 (10 dias) × 2 = 20
 *            → 20 × 20 ÷ 31 = 12,903 → 12,90
 *  Beta IA : vínculo 15..31 ∩ vigência 5..31 = 17 dias → 60 × 17 ÷ 31 = 32,903 → 32,90
 *  Total previsto: 127,10.
 */
export const GOLDEN_APURACAO: readonly GoldenLine[] = [
  {
    cliente: "Alfa",
    featureKey: "bolten.ai_agent",
    billingMode: "PER_CLIENT_MONTHLY",
    unitDays: 21,
    activeDays: 21,
    offDays: 10,
    daysInMonth: 31,
    unitCostSnapshot: 60,
    forecastAmount: 40.65,
    linkEstimated: true,
  },
  {
    cliente: "Alfa",
    featureKey: "bolten.crm",
    billingMode: "PER_UNIT_MONTHLY",
    unitDays: 63,
    activeDays: 21,
    offDays: 10,
    daysInMonth: 31,
    unitCostSnapshot: 20,
    forecastAmount: 40.65,
    linkEstimated: true,
  },
  {
    cliente: "Beta",
    featureKey: "bolten.ai_agent",
    billingMode: "PER_CLIENT_MONTHLY",
    unitDays: 17,
    activeDays: 17,
    offDays: 0,
    daysInMonth: 31,
    unitCostSnapshot: 60,
    forecastAmount: 32.9,
    linkEstimated: false,
  },
  {
    cliente: "Beta",
    featureKey: "bolten.crm",
    billingMode: "PER_UNIT_MONTHLY",
    unitDays: 20,
    activeDays: 10,
    offDays: 0,
    daysInMonth: 31,
    unitCostSnapshot: 20,
    forecastAmount: 12.9,
    linkEstimated: false,
  },
];

export const GOLDEN_FORECAST_TOTAL = 127.1;

/**
 * Rateio do real (R$ 150,00) por maiores restos sobre o previsto em centavos
 * (pesos 4065, 4065, 3290, 1290; Σ 12710):
 *  pisos 4797, 4797, 3882, 1522 = 14998; sobram 2 → maiores restos
 *  (9780 da Beta IA, 5380 da Beta CRM) → 47,97 / 47,97 / 38,83 / 15,23.
 */
export const GOLDEN_REAL_RATEADO: Readonly<Record<string, number>> = {
  "Alfa:bolten.ai_agent": 47.97,
  "Alfa:bolten.crm": 47.97,
  "Beta:bolten.ai_agent": 38.83,
  "Beta:bolten.crm": 15.23,
};

export const GOLDEN_REAL_TOTAL = 150;

/** Linhas gravadas da competência, no formato de `GOLDEN_APURACAO` + real. */
export async function linhasGravadas(tenantId: string) {
  return (
    await prisma.externalAddonCostAccrual.findMany({
      where: { tenantId, competence: GOLDEN_COMPETENCE },
      include: { client: { select: { companyName: true } } },
    })
  )
    .map((row) => ({
      cliente: row.client.companyName,
      featureKey: row.featureKey,
      billingMode: row.billingMode as string,
      unitDays: Number(row.unitDays),
      activeDays: row.activeDays,
      offDays: row.offDays,
      daysInMonth: row.daysInMonth,
      unitCostSnapshot: Number(row.unitCostSnapshot),
      forecastAmount: Number(row.forecastAmount),
      linkEstimated: row.linkEstimated,
      realAmount: row.realAmount === null ? null : Number(row.realAmount),
    }))
    .sort(
      (a, b) =>
        a.cliente.localeCompare(b.cliente) ||
        a.featureKey.localeCompare(b.featureKey),
    );
}

/** O esperado de `linhasGravadas` depois da conciliação. */
export function goldenConciliado() {
  return GOLDEN_APURACAO.map((linha) => ({
    ...linha,
    realAmount: GOLDEN_REAL_RATEADO[`${linha.cliente}:${linha.featureKey}`],
  }));
}

/** Fecha a competência, paga a conta real (R$ 150,00) e concilia. */
export async function executarCicloGolden(s: BoltenGoldenScenario) {
  const closed = await closeBoltenCompetence(s.scope, GOLDEN_COMPETENCE, {
    now: GOLDEN_CLOSE_NOW,
    timeZone: GOLDEN_TZ,
  });
  const payable = await prisma.invoice.findFirstOrThrow({
    where: {
      tenantId: s.tenantId,
      type: "PAYABLE",
      category: "Repasse Bolten",
    },
  });
  await prisma.invoice.update({
    where: { id: payable.id },
    data: {
      amount: GOLDEN_REAL_TOTAL,
      paidAmount: GOLDEN_REAL_TOTAL,
      status: "PAID",
      paidAt: new Date("2026-11-10T15:00:00Z"),
    },
  });
  const reconciled = await reconcileBoltenCompetence(
    s.scope,
    GOLDEN_COMPETENCE,
    { now: new Date("2026-11-11T12:00:00Z") },
  );
  return { closed, reconciled, payableId: payable.id };
}
