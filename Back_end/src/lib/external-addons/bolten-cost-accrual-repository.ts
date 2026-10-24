/**
 * Apuração mensal do custo por PROVIDER (PR 4D.2 do Bolten; por provider
 * desde o 5B.2.3) — leitura e gravação.
 *
 * `ExternalAddonCostAccrual` é ANALÍTICO: não é Invoice, não é PAYABLE e não
 * entra no lucro realizado. O custo REAL vem do perfil de custo do provider no
 * registry (`ProviderDefinition.cost.realCost`):
 *  - `COMPETENCE_PAYABLE` (Bolten): UMA conta a pagar por provider/competência,
 *    lançada pelo fechamento ("Repasse Bolten"), que o admin ajusta ao valor
 *    cobrado e paga pelo Financeiro;
 *  - `SUBSCRIPTION`: a conta já existe (assinatura da ferramenta); o
 *    fechamento NUNCA lança outra — a conciliação aponta para ela.
 * A conciliação rateia o real entre as linhas, congela a competência e a
 * aponta para a conta real. A capacidade ociosa (plano com teto) fica com o
 * provider: entra no rateio como peso, sem linha de cliente.
 *
 * Ciclo, por tenant + espaço + competência + PROVIDER: EM ANDAMENTO (ao vivo,
 * nada gravado) → FECHADO (`lockedAt`: previsto congelado) → CONCILIADO
 * (`reconciledAt`: realizado congelado). Fechada e conciliada são imutáveis.
 *
 * Locks (`pg_advisory_xact_lock`), sempre nesta ordem: 1) ferramenta da conta
 * real do provider (só o fechamento: impede duas "Repasse Bolten"); 2) a
 * competência do provider. Nenhuma chamada externa.
 *
 * As funções `…Bolten…` são o caso BOLTEN, com o formato de antes — o golden
 * (`bolten-golden.integration.test.ts`) prova que nenhum centavo mudou.
 */

import type { IntegrationPlatform, Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api-errors";
import { recordCommercialEventTx } from "@backend/lib/comercial/eventos";
import { operationTimeZone } from "@backend/lib/ciclo-vida/repository";
import { asIntegrationPlatform } from "@backend/lib/provedores/platform";
import { listProviderOffPeriods } from "@backend/lib/provedores/off-periods";
import { providerCostProfile } from "@backend/lib/provedores/registry";
import type {
  ProviderCostProfile,
  ProviderDefinition,
} from "@backend/lib/provedores/types";
import { externalAddonUnitCost } from "./pricing";
import {
  allocateRealCost,
  competenceToClose,
  compareForecastToReal,
  fromCents,
  isValidCompetence,
  monthOfCompetence,
  toCents,
  type AccrualLine,
  type AccrualWindow,
  type CompetenceComparison,
} from "./bolten-cost-accrual";
import { forecastMonthFor } from "./bolten-cost-forecast";
import { LIVE_CONTRACT_OR_SITE_PACKAGE } from "./entitlement-origin";
import { parseExternalAddonSnapshots } from "./entitlements";
import { loadLinkWindows } from "./bolten-link-history";
import {
  computeProviderAccruals,
  isProviderAccrualBillingMode,
  type ProviderAccrualLine,
  type ProviderAccrualTool,
  type ProviderEntitlementInput,
  type ProviderOverheadLine,
  type ProviderTrialInput,
} from "./provider-cost-accrual";

type Db = PrismaClient | Prisma.TransactionClient;

export interface BoltenAccrualScope {
  tenantId: string;
  space: string;
}

export type ProviderAccrualScope = BoltenAccrualScope;

const BOLTEN = "BOLTEN";

interface CostedProvider {
  def: ProviderDefinition;
  profile: ProviderCostProfile;
  platform: IntegrationPlatform;
}

/** Provider da apuração: registrado, com perfil de custo e plataforma válida. */
function requireCostedProvider(provider: string): CostedProvider {
  const resolved = providerCostProfile(provider);
  if (resolved.status !== "CONFIGURED") {
    // Nunca "custo zero" em silêncio: sem perfil não há apuração.
    throw new BadRequestError("Custo não configurado para este provider.");
  }
  const platform = asIntegrationPlatform(resolved.def.key);
  if (!platform) {
    throw new BadRequestError("Custo não configurado para este provider.");
  }
  return { def: resolved.def, profile: resolved.profile, platform };
}

/**
 * Linhas do provider. Linha anterior ao 5B.2.3 sem `provider` é do Bolten (a
 * migration fez o backfill; o `null` só aparece se alguém gravou fora dela).
 */
function rowsOf(
  providerKey: string,
): Prisma.ExternalAddonCostAccrualWhereInput {
  return providerKey === BOLTEN
    ? { OR: [{ provider: BOLTEN }, { provider: null }] }
    : { provider: providerKey };
}

// ---------------------------------------------------------------------------
// Leitura da entrada (somente SELECT)
// ---------------------------------------------------------------------------

export interface NotAccruedAddon {
  externalAddonId: string;
  featureKey: string;
  /** Modo de cobrança sem apuração mensal (ex.: ONE_TIME). */
  reason: "BILLING_MODE";
}

export interface ProviderCompetenceComputation {
  lines: ProviderAccrualLine[];
  overhead: ProviderOverheadLine[];
  /** Add-ons do provider que a apuração não cobre — mostrados, nunca zerados. */
  notAccrued: NotAccruedAddon[];
}

/**
 * Apuração calculada do mês para UM provider: o que o fechamento gravaria.
 * SOMENTE LEITURA. Add-on entra quando `ExternalAddon.provider` é exatamente a
 * chave do registry (como o catálogo semeia) e, com lista fechada no registry,
 * quando a `featureKey` está nela.
 */
export async function computeProviderCompetence(
  scope: ProviderAccrualScope,
  providerKey: string,
  competence: string,
  timeZone: string,
): Promise<ProviderCompetenceComputation> {
  const { def, profile, platform } = requireCostedProvider(providerKey);
  const month = monthOfCompetence(competence);
  const empty: ProviderCompetenceComputation = {
    lines: [],
    overhead: [],
    notAccrued: [],
  };

  const addons = await prisma.externalAddon.findMany({
    where: { tenantId: scope.tenantId, space: scope.space, provider: def.key },
    select: {
      id: true,
      featureKey: true,
      commercialName: true,
      costAmount: true,
      exchangeRateToBRL: true,
      costBillingMode: true,
      capacityUnits: true,
      active: true,
    },
  });
  const tools: ProviderAccrualTool[] = [];
  const notAccrued: NotAccruedAddon[] = [];
  for (const addon of addons) {
    if (def.featureKeys && !def.featureKeys.includes(addon.featureKey)) {
      continue;
    }
    if (!isProviderAccrualBillingMode(addon.costBillingMode)) {
      notAccrued.push({
        externalAddonId: addon.id,
        featureKey: addon.featureKey,
        reason: "BILLING_MODE",
      });
      continue;
    }
    const costBRL = Number(addon.costAmount) * Number(addon.exchangeRateToBRL);
    tools.push({
      externalAddonId: addon.id,
      featureKey: addon.featureKey,
      commercialName: addon.commercialName,
      billingMode: addon.costBillingMode,
      unitCostBRL: externalAddonUnitCost(costBRL, {
        costBillingMode: addon.costBillingMode,
        capacityUnits: addon.capacityUnits,
      }),
      planMonthlyBRL: Math.round((costBRL + Number.EPSILON) * 100) / 100,
      capacityUnits: addon.capacityUnits,
      active: addon.active,
    });
  }
  if (tools.length === 0) return { ...empty, notAccrued };

  // Folga de fuso nas bordas do mês (UTC−3): o filtro é largo, o pró-rata é
  // exato (`activeDaysOfMonth`, no fuso da operação).
  const monthStart = new Date(Date.UTC(month.year, month.month - 1, 1));
  monthStart.setUTCDate(monthStart.getUTCDate() - 1);
  const monthEnd = new Date(Date.UTC(month.year, month.month, 1, 12, 0, 0));

  const rows = await prisma.clientFeatureEntitlement.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      externalAddonId: { in: tools.map((tool) => tool.externalAddonId) },
      client: { deletedAt: null },
      AND: [LIVE_CONTRACT_OR_SITE_PACKAGE],
      startedAt: { lt: monthEnd },
      OR: [{ active: true, endedAt: null }, { endedAt: { gte: monthStart } }],
    },
    select: {
      clientId: true,
      featureKey: true,
      quantity: true,
      startedAt: true,
      endedAt: true,
      client: { select: { companyName: true } },
    },
  });
  const entitlements: ProviderEntitlementInput[] = rows.map((row) => ({
    clientId: row.clientId,
    clientName: row.client.companyName,
    featureKey: row.featureKey,
    quantity: Number(row.quantity),
    startedAt: row.startedAt,
    endedAt: row.endedAt,
  }));
  const trials = await loadTrialWindows(scope, tools, monthStart, monthEnd);

  const clientIds = [
    ...new Set([...entitlements, ...trials].map((e) => e.clientId)),
  ];
  if (clientIds.length === 0) {
    return {
      ...computeProviderAccruals({
        month,
        timeZone,
        tools,
        entitlements: [],
        linkWindowsByClient: new Map(),
        offWindowsByClient: new Map(),
        offDaysBillable: profile.offDaysBillable,
      }),
      notAccrued,
    };
  }

  // Janelas de vínculo vêm do histórico append-only (evento) e, antes dele, da
  // linha de ClientIntegration marcada como estimada.
  const linkWindowsByClient = await loadLinkWindows(scope, platform, clientIds);

  // Períodos OFF das operações aplicadas — união da fila legada com a genérica,
  // deduplicada (ver `off-periods.ts`) — com a CONTA a que pertencem:
  // desligar a conta A não desliga a B depois de uma troca.
  const offWindowsByClient = new Map<string, AccrualWindow[]>();
  for (const clientId of clientIds) {
    if (!linkWindowsByClient.has(clientId)) continue;
    const periods = await listProviderOffPeriods(
      { ...scope, clientId },
      platform,
    );
    if (periods.length === 0) continue;
    offWindowsByClient.set(
      clientId,
      periods.map((period) => ({
        startedAt: period.offFrom,
        endedAt: period.offUntil,
        projectId: period.externalRef,
      })),
    );
  }

  return {
    ...computeProviderAccruals({
      month,
      timeZone,
      tools,
      entitlements,
      trials,
      linkWindowsByClient,
      offWindowsByClient,
      offDaysBillable: profile.offDaysBillable,
    }),
    notAccrued,
  };
}

/**
 * Testes grátis que tocam o mês, com o add-on congelado na compra
 * (`Deal.metadata.purchase.addons`): o custo do provider durante o teste entra
 * na apuração (decisão do proprietário), marcado como teste.
 */
async function loadTrialWindows(
  scope: ProviderAccrualScope,
  tools: readonly ProviderAccrualTool[],
  monthStart: Date,
  monthEnd: Date,
): Promise<ProviderTrialInput[]> {
  const featureById = new Map(
    tools.map((tool) => [tool.externalAddonId, tool.featureKey]),
  );
  const deals = await prisma.deal.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      deletedAt: null,
      clientId: { not: null },
      client: { deletedAt: null },
      trialStartedAt: { not: null, lt: monthEnd },
      OR: [{ trialEndsAt: null }, { trialEndsAt: { gte: monthStart } }],
    },
    select: {
      clientId: true,
      trialStartedAt: true,
      trialEndsAt: true,
      metadata: true,
      client: { select: { companyName: true } },
    },
  });
  const out: ProviderTrialInput[] = [];
  for (const deal of deals) {
    if (!deal.clientId || !deal.client || !deal.trialStartedAt) continue;
    const metadata =
      deal.metadata &&
      typeof deal.metadata === "object" &&
      !Array.isArray(deal.metadata)
        ? (deal.metadata as Record<string, unknown>)
        : null;
    const purchase = metadata?.purchase;
    const addons =
      purchase && typeof purchase === "object" && !Array.isArray(purchase)
        ? parseExternalAddonSnapshots(
            (purchase as Record<string, unknown>).addons,
          )
        : [];
    for (const snapshot of addons) {
      // A ferramenta vem SEMPRE do catálogo do tenant+espaço, nunca do texto
      // do snapshot.
      const featureKey = featureById.get(snapshot.externalAddonId);
      if (!featureKey) continue;
      out.push({
        clientId: deal.clientId,
        clientName: deal.client.companyName,
        featureKey,
        quantity: snapshot.quantity,
        startedAt: deal.trialStartedAt,
        endedAt: deal.trialEndsAt,
      });
    }
  }
  return out;
}

/**
 * Apuração calculada do mês do Bolten. SOMENTE LEITURA. Histórico: o vínculo
 * é a janela do evento (ou da linha de ClientIntegration, estimada).
 */
export async function computeCompetenceLines(
  scope: BoltenAccrualScope,
  competence: string,
  timeZone: string,
): Promise<AccrualLine[]> {
  const { lines } = await computeProviderCompetence(
    scope,
    BOLTEN,
    competence,
    timeZone,
  );
  return lines.map(toAccrualLine);
}

function toAccrualLine(line: ProviderAccrualLine): AccrualLine {
  return {
    clientId: line.clientId,
    clientName: line.clientName,
    externalAddonId: line.externalAddonId,
    featureKey: line.featureKey,
    toolName: line.toolName,
    billingMode: line.billingMode as AccrualLine["billingMode"],
    unitDays: line.unitDays,
    activeDays: line.activeDays,
    offDays: line.offDays,
    daysInMonth: line.daysInMonth,
    unitCostSnapshot: line.unitCostSnapshot,
    forecastAmount: line.forecastAmount,
    linkEstimated: line.linkEstimated,
  };
}

// ---------------------------------------------------------------------------
// Locks
// ---------------------------------------------------------------------------

async function lockRealCostTool(
  tx: Prisma.TransactionClient,
  scope: ProviderAccrualScope,
  providerKey: string,
): Promise<void> {
  const key = `cost-accrual-tool:${scope.tenantId}:${scope.space}:${providerKey}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

async function lockCompetence(
  tx: Prisma.TransactionClient,
  scope: ProviderAccrualScope,
  providerKey: string,
  competence: string,
): Promise<void> {
  const key = `cost-accrual:${scope.tenantId}:${scope.space}:${providerKey}:${competence}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

// ---------------------------------------------------------------------------
// Ferramenta e conta a pagar da competência
// ---------------------------------------------------------------------------

/**
 * Ferramenta da conta real ("Repasse Bolten"): reaproveita a existente (mais
 * antiga, não excluída); senão cria INATIVA e sem custo. Inativa de propósito:
 * o módulo Ferramentas só gera a série recorrente de ferramenta ATIVA — e essa
 * série entraria no custo/hora do Precifica. A conta real é lançada por
 * competência, NÃO recorrente, pela apuração. Chamar sob `lockRealCostTool`.
 */
async function ensureRealCostTool(
  tx: Prisma.TransactionClient,
  scope: ProviderAccrualScope,
  real: { toolName: string; category: string },
  displayName: string,
): Promise<{ id: string }> {
  const existing = await tx.tool.findFirst({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      deletedAt: null,
      name: { equals: real.toolName, mode: "insensitive" },
    },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (existing) return existing;
  return tx.tool.create({
    data: {
      tenantId: scope.tenantId,
      space: scope.space,
      name: real.toolName,
      category: real.category,
      cost: 0,
      cycle: "MONTHLY",
      active: false,
      notes:
        displayName === "Bolten"
          ? "Âncora da conta a pagar do repasse mensal à Bolten (PR 4D.2). Uma conta por competência, lançada pela apuração; não gera série recorrente."
          : `Âncora da conta a pagar mensal de ${displayName} (5B.2.3). Uma conta por competência, lançada pela apuração; não gera série recorrente.`,
    },
    select: { id: true },
  });
}

/** Vencimento provisório da conta: dia 10 do mês seguinte à competência. */
function provisionalDueDate(competence: string): Date {
  const month = monthOfCompetence(competence);
  return new Date(Date.UTC(month.year, month.month, 10));
}

// ---------------------------------------------------------------------------
// Fechamento
// ---------------------------------------------------------------------------

export type CompetenceStatus = "EM_ANDAMENTO" | "FECHADO" | "CONCILIADO";

export interface CloseCompetenceResult {
  competence: string;
  status: CompetenceStatus;
  /** Já congelada: o previsto não foi reescrito. */
  skipped: boolean;
  lines: number;
  forecastTotalBRL: number;
  payableInvoiceId: string | null;
}

/**
 * Fecha (CONGELA) a competência do provider: grava as linhas JÁ travadas
 * (`lockedAt`) e, se o custo real for por competência, garante UMA conta a
 * pagar. Dali em diante o previsto não é recalculado — mudar ExternalAddon,
 * entitlement ou vínculo depois não altera o passado. Fechar de novo é
 * idempotente: só mantém a conta (lado "real"), nunca toca o previsto. Só fecha
 * mês já encerrado; o corrente é ao vivo. Concorrência: lock por competência
 * do provider.
 */
export async function closeProviderCompetence(
  scope: ProviderAccrualScope,
  providerKey: string,
  competence: string,
  options: { now?: Date; timeZone?: string } = {},
): Promise<CloseCompetenceResult> {
  if (!isValidCompetence(competence)) {
    throw new BadRequestError("Competência inválida (use AAAA-MM).");
  }
  const provider = requireCostedProvider(providerKey);
  const key = provider.def.key;
  const timeZone = options.timeZone ?? (await operationTimeZone());
  const now = options.now ?? new Date();
  if (competence >= forecastMonthFor(now, timeZone).competencia) {
    throw new BadRequestError(
      "A competência ainda está em andamento: o fechamento só vale depois do fim do mês.",
    );
  }
  const own = { ...scope, competence, ...rowsOf(key) };

  // Só calcula se ainda não estiver congelada (a checagem decisiva é a de
  // dentro da transação, sob o lock).
  const alreadyFrozen =
    (await prisma.externalAddonCostAccrual.count({
      where: { ...own, lockedAt: { not: null } },
    })) > 0;
  const computed = alreadyFrozen
    ? { lines: [], overhead: [], notAccrued: [] }
    : await computeProviderCompetence(scope, key, competence, timeZone);
  const { lines } = computed;
  const overheadCents = computed.overhead.reduce(
    (sum, row) => sum + toCents(row.amount),
    0,
  );
  const real = provider.profile.realCost;
  const isBolten = key === BOLTEN;

  return prisma.$transaction(
    async (tx) => {
      await lockRealCostTool(tx, scope, key);
      await lockCompetence(tx, scope, key, competence);

      const current = await tx.externalAddonCostAccrual.findMany({
        where: own,
        select: {
          id: true,
          clientId: true,
          externalAddonId: true,
          lockedAt: true,
          reconciledAt: true,
          forecastAmount: true,
          realPayableInvoiceId: true,
          unitCostSnapshot: true,
          capacityUnitsSnapshot: true,
        },
      });
      const knownInvoiceId =
        current.find((row) => row.realPayableInvoiceId)?.realPayableInvoiceId ??
        null;

      // ---- Já congelada: o previsto não é tocado --------------------------
      if (current.some((row) => row.lockedAt !== null)) {
        const forecastCents = current.reduce(
          (sum, row) => sum + toCents(Number(row.forecastAmount)),
          0,
        );
        const reconciled = current.every((row) => row.reconciledAt !== null);
        let payableInvoiceId = knownInvoiceId;
        if (
          !reconciled &&
          forecastCents > 0 &&
          real.kind === "COMPETENCE_PAYABLE"
        ) {
          // Lado "real" apenas: conta cancelada/excluída é refeita e religada.
          payableInvoiceId = await ensureCompetencePayable(
            tx,
            scope,
            provider,
            {
              competence,
              knownInvoiceId,
              forecastCents: forecastCents + frozenOverheadCents(current),
            },
          );
          // Só escreve se a conta mudou: fechar de novo não toca em nada.
          if (payableInvoiceId !== knownInvoiceId) {
            await tx.externalAddonCostAccrual.updateMany({
              where: { ...own, reconciledAt: null },
              data: { realPayableInvoiceId: payableInvoiceId },
            });
          }
        }
        return {
          competence,
          status: reconciled ? ("CONCILIADO" as const) : ("FECHADO" as const),
          skipped: true,
          lines: current.length,
          forecastTotalBRL: fromCents(forecastCents),
          payableInvoiceId,
        };
      }

      // ---- Fechamento: grava e congela ------------------------------------
      const keep = new Set<string>();
      for (const line of lines) {
        keep.add(`${line.clientId}\u0000${line.externalAddonId}`);
        const data = {
          provider: key,
          featureKey: line.featureKey,
          billingMode: line.billingMode,
          unitDays: line.unitDays,
          activeDays: line.activeDays,
          offDays: line.offDays,
          daysInMonth: line.daysInMonth,
          unitCostSnapshot: line.unitCostSnapshot,
          capacityUnitsSnapshot: line.capacityUnits,
          forecastAmount: line.forecastAmount,
          linkEstimated: line.linkEstimated,
          lockedAt: now,
        };
        await tx.externalAddonCostAccrual.upsert({
          where: {
            tenantId_space_competence_clientId_externalAddonId: {
              ...scope,
              competence,
              clientId: line.clientId,
              externalAddonId: line.externalAddonId,
            },
          },
          create: {
            ...scope,
            competence,
            clientId: line.clientId,
            externalAddonId: line.externalAddonId,
            ...data,
          },
          update: data,
        });
      }
      // Restos não congelados de uma versão anterior que não existem mais.
      const stale = current.filter(
        (row) => !keep.has(`${row.clientId}\u0000${row.externalAddonId}`),
      );
      if (stale.length > 0) {
        await tx.externalAddonCostAccrual.deleteMany({
          where: { id: { in: stale.map((row) => row.id) }, lockedAt: null },
        });
      }

      const forecastCents = lines.reduce(
        (sum, line) => sum + toCents(line.forecastAmount),
        0,
      );
      let payableInvoiceId: string | null = null;
      if (lines.length > 0) {
        if (real.kind === "COMPETENCE_PAYABLE") {
          payableInvoiceId = await ensureCompetencePayable(
            tx,
            scope,
            provider,
            {
              competence,
              knownInvoiceId,
              forecastCents: forecastCents + overheadCents,
            },
          );
          await tx.externalAddonCostAccrual.updateMany({
            where: { ...own, reconciledAt: null },
            data: { realPayableInvoiceId: payableInvoiceId },
          });
        }
        // Custo de teste grátis apurado: fica IDENTIFICADO na trilha, por
        // linha (a linha congelada guarda só o total do mês).
        const trial = computed.lines
          .filter((line) => line.trialDays > 0)
          .map((line) => ({
            clientId: line.clientId,
            externalAddonId: line.externalAddonId,
            trialDays: line.trialDays,
            trialCents: toCents(line.trialAmount),
          }));
        await recordCommercialEventTx(tx, {
          tenantId: scope.tenantId,
          space: scope.space,
          type: isBolten
            ? "bolten.cost_competence_closed"
            : "provider.cost_competence_closed",
          message: isBolten
            ? `Apuração Bolten de ${competence} fechada (previsto ${fromCents(forecastCents).toFixed(2)}).`
            : `Apuração de ${provider.def.displayName} de ${competence} fechada (previsto ${fromCents(forecastCents).toFixed(2)}).`,
          invoiceId: payableInvoiceId ?? undefined,
          metadata: {
            competence,
            provider: key,
            lines: lines.length,
            forecastCents,
            overheadCents,
            ...(trial.length > 0 ? { trial } : {}),
            closedAt: now.toISOString(),
          },
        });
      }

      return {
        competence,
        status: "FECHADO" as const,
        skipped: false,
        lines: lines.length,
        forecastTotalBRL: fromCents(forecastCents),
        payableInvoiceId,
      };
    },
    { timeout: 30_000 },
  );
}

/** Fecha a competência do Bolten (4D.2) — o formato de sempre. */
export function closeBoltenCompetence(
  scope: BoltenAccrualScope,
  competence: string,
  options: { now?: Date; timeZone?: string } = {},
): Promise<CloseCompetenceResult> {
  return closeProviderCompetence(scope, BOLTEN, competence, options);
}

/**
 * Capacidade ociosa de uma competência JÁ congelada, reconstruída pelos
 * snapshots (custo da unidade × teto − previsto das linhas do add-on).
 */
function frozenOverheadCents(
  rows: ReadonlyArray<{
    externalAddonId: string;
    forecastAmount: Prisma.Decimal | number;
    unitCostSnapshot: Prisma.Decimal | number;
    capacityUnitsSnapshot: number | null;
  }>,
): number {
  const byAddon = new Map<string, { plan: number; used: number }>();
  for (const row of rows) {
    if (row.capacityUnitsSnapshot === null) continue;
    const entry = byAddon.get(row.externalAddonId) ?? {
      plan: toCents(Number(row.unitCostSnapshot) * row.capacityUnitsSnapshot),
      used: 0,
    };
    entry.used += toCents(Number(row.forecastAmount));
    byAddon.set(row.externalAddonId, entry);
  }
  let total = 0;
  for (const { plan, used } of byAddon.values())
    total += Math.max(0, plan - used);
  return total;
}

/**
 * Uma conta a pagar viva por provider/competência. Já ligada e viva (não
 * excluída nem cancelada) → reaproveita; senão cria a PROVISÓRIA com o previsto
 * — o admin a ajusta ao valor cobrado e a paga pelo Financeiro.
 */
async function ensureCompetencePayable(
  tx: Prisma.TransactionClient,
  scope: ProviderAccrualScope,
  provider: CostedProvider,
  input: {
    competence: string;
    knownInvoiceId: string | null;
    forecastCents: number;
  },
): Promise<string | null> {
  const real = provider.profile.realCost;
  if (real.kind !== "COMPETENCE_PAYABLE") return input.knownInvoiceId;
  if (input.knownInvoiceId) {
    const alive = await tx.invoice.findFirst({
      where: {
        id: input.knownInvoiceId,
        ...scope,
        type: "PAYABLE",
        deletedAt: null,
        status: { not: "CANCELLED" },
      },
      select: { id: true },
    });
    if (alive) return alive.id;
  }
  if (input.forecastCents <= 0) return null;
  const tool = await ensureRealCostTool(
    tx,
    scope,
    real,
    provider.def.displayName,
  );
  const created = await tx.invoice.create({
    data: {
      tenantId: scope.tenantId,
      space: scope.space,
      type: "PAYABLE",
      description: `${real.toolName} — competência ${input.competence}`,
      amount: fromCents(input.forecastCents),
      dueDate: provisionalDueDate(input.competence),
      status: "PENDING",
      // NÃO recorrente: série recorrente sem cliente entraria no custo/hora do
      // Precifica e seria clonada pelo motor genérico.
      recurring: false,
      toolId: tool.id,
      category: real.category,
      notes:
        provider.def.key === BOLTEN
          ? "Valor PROVISÓRIO (previsto da apuração). Ajuste ao valor cobrado pela Bolten e marque como paga; depois concilie a competência."
          : `Valor PROVISÓRIO (previsto da apuração). Ajuste ao valor cobrado por ${provider.def.displayName} e marque como paga; depois concilie a competência.`,
    },
    select: { id: true },
  });
  return created.id;
}

// ---------------------------------------------------------------------------
// Conciliação
// ---------------------------------------------------------------------------

export interface ReconcileResult {
  competence: string;
  alreadyReconciled: boolean;
  realTotalBRL: number;
  forecastTotalBRL: number;
  payableInvoiceId: string;
  lines: number;
}

const OVERHEAD_KEY = "\u0000overhead";

/**
 * Concilia a competência do provider com a conta a pagar real (já PAGA no
 * Financeiro): rateia o total real entre as linhas por previsto (a capacidade
 * ociosa entra como peso do PROVIDER, sem linha), exatamente em centavos, e
 * acrescenta SÓ o realizado (`realAmount`, `realPayableInvoiceId`,
 * `reconciledAt`). O previsto já está congelado e não é tocado. Idempotente.
 *
 * Custo real por assinatura (`SUBSCRIPTION`): a conta já existe no
 * Financeiro e é informada (`payableInvoiceId`); tem de ser da ferramenta do
 * perfil, paga, e não pode estar conciliando outra competência ou provider.
 */
export async function reconcileProviderCompetence(
  scope: ProviderAccrualScope,
  providerKey: string,
  competence: string,
  options: { now?: Date; payableInvoiceId?: string } = {},
): Promise<ReconcileResult> {
  if (!isValidCompetence(competence)) {
    throw new BadRequestError("Competência inválida (use AAAA-MM).");
  }
  const provider = requireCostedProvider(providerKey);
  const key = provider.def.key;
  const real = provider.profile.realCost;
  const now = options.now ?? new Date();
  const own = { ...scope, competence, ...rowsOf(key) };

  return prisma.$transaction(
    async (tx) => {
      await lockCompetence(tx, scope, key, competence);
      const rows = await tx.externalAddonCostAccrual.findMany({
        where: own,
        orderBy: [{ clientId: "asc" }, { externalAddonId: "asc" }],
      });
      if (rows.length === 0) {
        throw new NotFoundError("Competência sem apuração fechada.");
      }
      const linkedInvoiceId =
        rows.find((row) => row.realPayableInvoiceId)?.realPayableInvoiceId ??
        null;
      const forecastCents = rows.reduce(
        (sum, row) => sum + toCents(Number(row.forecastAmount)),
        0,
      );

      if (rows.every((row) => row.reconciledAt !== null)) {
        return {
          competence,
          alreadyReconciled: true,
          realTotalBRL: fromCents(
            rows.reduce((s, r) => s + toCents(Number(r.realAmount ?? 0)), 0),
          ),
          forecastTotalBRL: fromCents(forecastCents),
          payableInvoiceId: linkedInvoiceId ?? "",
          lines: rows.length,
        };
      }
      if (rows.some((row) => row.lockedAt === null)) {
        throw new ConflictError(
          "A competência ainda não foi fechada. Feche a apuração antes de conciliar.",
        );
      }

      const invoiceId =
        real.kind === "SUBSCRIPTION"
          ? (options.payableInvoiceId ?? linkedInvoiceId)
          : linkedInvoiceId;
      if (!invoiceId) {
        throw new ConflictError(
          real.kind === "SUBSCRIPTION"
            ? "Informe a conta a pagar da assinatura desta competência."
            : key === BOLTEN
              ? "A competência não tem conta a pagar da Bolten. Feche a apuração de novo."
              : "A competência não tem conta a pagar. Feche a apuração de novo.",
        );
      }
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, ...scope, type: "PAYABLE", deletedAt: null },
        select: {
          id: true,
          status: true,
          amount: true,
          paidAmount: true,
          toolId: true,
        },
      });
      if (!invoice || invoice.status === "CANCELLED") {
        throw new ConflictError(
          "A conta a pagar da competência não está mais disponível. Feche a apuração de novo.",
        );
      }
      if (invoice.status !== "PAID") {
        throw new ConflictError(
          key === BOLTEN
            ? "Marque a conta a pagar da Bolten como paga no Financeiro antes de conciliar."
            : "Marque a conta a pagar como paga no Financeiro antes de conciliar.",
        );
      }
      if (real.kind === "SUBSCRIPTION") {
        await assertSubscriptionInvoice(tx, scope, real.toolName, invoice, {
          competence,
          providerKey: key,
        });
      }

      const realCents = toCents(Number(invoice.paidAmount ?? invoice.amount));
      const overheadCents = frozenOverheadCents(rows);
      const shares = allocateRealCost(realCents, [
        ...rows.map((row) => ({
          key: row.id,
          weightCents: toCents(Number(row.forecastAmount)),
        })),
        ...(overheadCents > 0
          ? [{ key: OVERHEAD_KEY, weightCents: overheadCents }]
          : []),
      ]);
      for (const row of rows) {
        await tx.externalAddonCostAccrual.update({
          where: { id: row.id },
          data: {
            realAmount: fromCents(shares.get(row.id) ?? 0),
            realPayableInvoiceId: invoice.id,
            reconciledAt: now,
          },
        });
      }
      const isBolten = key === BOLTEN;
      await recordCommercialEventTx(tx, {
        tenantId: scope.tenantId,
        space: scope.space,
        type: isBolten
          ? "bolten.cost_competence_reconciled"
          : "provider.cost_competence_reconciled",
        message: isBolten
          ? `Apuração Bolten de ${competence} conciliada com a conta a pagar (real ${fromCents(realCents).toFixed(2)}).`
          : `Apuração de ${provider.def.displayName} de ${competence} conciliada com a conta a pagar (real ${fromCents(realCents).toFixed(2)}).`,
        invoiceId: invoice.id,
        metadata: {
          competence,
          provider: key,
          realCents,
          forecastCents,
          overheadRealCents: shares.get(OVERHEAD_KEY) ?? 0,
          lines: rows.length,
        },
      });
      return {
        competence,
        alreadyReconciled: false,
        realTotalBRL: fromCents(realCents),
        forecastTotalBRL: fromCents(forecastCents),
        payableInvoiceId: invoice.id,
        lines: rows.length,
      };
    },
    { timeout: 30_000 },
  );
}

/** Concilia a competência do Bolten (4D.2) — o formato de sempre. */
export function reconcileBoltenCompetence(
  scope: BoltenAccrualScope,
  competence: string,
  options: { now?: Date } = {},
): Promise<ReconcileResult> {
  return reconcileProviderCompetence(scope, BOLTEN, competence, options);
}

/** A conta informada é MESMO a da assinatura do provider, e só desta competência. */
async function assertSubscriptionInvoice(
  tx: Prisma.TransactionClient,
  scope: ProviderAccrualScope,
  toolName: string,
  invoice: { id: string; toolId: string | null },
  current: { competence: string; providerKey: string },
): Promise<void> {
  const tool = invoice.toolId
    ? await tx.tool.findFirst({
        where: { id: invoice.toolId, ...scope },
        select: { name: true },
      })
    : null;
  const sameName =
    tool !== null &&
    tool.name.trim().toLocaleLowerCase("pt-BR") ===
      toolName.trim().toLocaleLowerCase("pt-BR");
  if (!sameName) {
    throw new BadRequestError(
      `A conta informada não é da assinatura "${toolName}".`,
    );
  }
  const elsewhere = await tx.externalAddonCostAccrual.findFirst({
    where: {
      realPayableInvoiceId: invoice.id,
      NOT: {
        AND: [
          { tenantId: scope.tenantId, space: scope.space },
          { competence: current.competence },
          rowsOf(current.providerKey),
        ],
      },
    },
    select: { id: true },
  });
  if (elsewhere) {
    throw new ConflictError(
      "Esta conta a pagar já concilia outra competência ou outro provider.",
    );
  }
}

// ---------------------------------------------------------------------------
// Relatório (painel)
// ---------------------------------------------------------------------------

export interface CompetenceReportLine {
  clientId: string;
  clientName: string;
  featureKey: string;
  toolName: string;
  billingMode: string;
  unitDays: number;
  activeDays: number;
  offDays: number;
  daysInMonth: number;
  unitCostSnapshot: number;
  forecastAmount: number;
  /** Rateio do real; `null` até conciliar (nunca zero). */
  realAmount: number | null;
  /** O vínculo de algum dia contado é estimado (sem evento registrado). */
  linkEstimated: boolean;
}

export interface CompetenceReport {
  competence: string;
  status: CompetenceStatus;
  /** Competências com apuração gravada, mais recentes primeiro. */
  availableCompetences: string[];
  summary: CompetenceComparison;
  payable: {
    invoiceId: string;
    status: "PENDING" | "PAID" | "CANCELLED";
    amount: number;
    paidAmount: number | null;
    dueDate: string;
  } | null;
  /** O admin já pode conciliar (conta paga e competência fechada). */
  canReconcile: boolean;
  /** Mês já encerrado e ainda sem fechamento: o admin pode congelá-lo. */
  canClose: boolean;
  lines: CompetenceReportLine[];
}

export interface ProviderCompetenceReport extends CompetenceReport {
  provider: string;
  /** Custo do provider que não é de cliente nenhum (ocioso/fixo), em reais. */
  overheadBRL: number;
  /** Dias de teste grátis por linha (só na apuração ao vivo). */
  trialDaysByLine: Record<string, number>;
  /** Add-ons do provider sem apuração mensal (ex.: ONE_TIME). */
  notAccrued: NotAccruedAddon[];
}

export async function getProviderCompetenceReport(
  scope: ProviderAccrualScope,
  providerKey: string,
  competence: string | null,
  options: { now?: Date; timeZone?: string } = {},
): Promise<ProviderCompetenceReport> {
  const provider = requireCostedProvider(providerKey);
  const key = provider.def.key;
  const now = options.now ?? new Date();
  const timeZone = options.timeZone ?? (await operationTimeZone());
  const current = forecastMonthFor(now, timeZone).competencia;
  const chosen = competence ?? current;
  if (!isValidCompetence(chosen)) {
    throw new BadRequestError("Competência inválida (use AAAA-MM).");
  }
  if (chosen > current) {
    throw new BadRequestError("Competência no futuro.");
  }

  const distinct = await prisma.externalAddonCostAccrual.findMany({
    where: { ...scope, ...rowsOf(key) },
    distinct: ["competence"],
    select: { competence: true },
    orderBy: { competence: "desc" },
    take: 36,
  });
  const available = [
    ...new Set([current, ...distinct.map((row) => row.competence)]),
  ].sort((a, b) => (a < b ? 1 : -1));

  const rows = await prisma.externalAddonCostAccrual.findMany({
    where: { ...scope, competence: chosen, ...rowsOf(key) },
    include: {
      client: { select: { companyName: true } },
      externalAddon: { select: { commercialName: true } },
    },
  });

  // EM ANDAMENTO = sem fechamento (nada congelado): ao vivo, pode mudar. Linha
  // sem `lockedAt` não é fechamento e nunca é mostrada como "Fechado".
  const frozen = rows.length > 0 && rows.every((row) => row.lockedAt !== null);
  if (!frozen) {
    const live = await computeProviderCompetence(scope, key, chosen, timeZone);
    const forecast = live.lines.reduce(
      (s, l) => s + toCents(l.forecastAmount),
      0,
    );
    return {
      provider: key,
      competence: chosen,
      status: "EM_ANDAMENTO",
      availableCompetences: available,
      summary: compareForecastToReal(fromCents(forecast), null),
      payable: null,
      canReconcile: false,
      canClose: chosen < current && live.lines.length > 0,
      lines: live.lines.map((line) => ({
        clientId: line.clientId,
        clientName: line.clientName,
        featureKey: line.featureKey,
        toolName: line.toolName,
        billingMode: line.billingMode,
        unitDays: line.unitDays,
        activeDays: line.activeDays,
        offDays: line.offDays,
        daysInMonth: line.daysInMonth,
        unitCostSnapshot: line.unitCostSnapshot,
        forecastAmount: line.forecastAmount,
        realAmount: null,
        linkEstimated: line.linkEstimated,
      })),
      overheadBRL: fromCents(
        live.overhead.reduce((s, row) => s + toCents(row.amount), 0),
      ),
      trialDaysByLine: Object.fromEntries(
        live.lines
          .filter((line) => line.trialDays > 0)
          .map((line) => [
            `${line.clientId}:${line.externalAddonId}`,
            line.trialDays,
          ]),
      ),
      notAccrued: live.notAccrued,
    };
  }

  const reconciled = rows.every((row) => row.reconciledAt !== null);
  const forecast = rows.reduce(
    (s, r) => s + toCents(Number(r.forecastAmount)),
    0,
  );
  const real = reconciled
    ? rows.reduce((s, r) => s + toCents(Number(r.realAmount ?? 0)), 0)
    : null;
  const invoiceId =
    rows.find((row) => row.realPayableInvoiceId)?.realPayableInvoiceId ?? null;
  const invoice = invoiceId
    ? await prisma.invoice.findFirst({
        where: { id: invoiceId, ...scope },
        select: {
          id: true,
          status: true,
          amount: true,
          paidAmount: true,
          dueDate: true,
          deletedAt: true,
        },
      })
    : null;
  const payable =
    invoice && !invoice.deletedAt
      ? {
          invoiceId: invoice.id,
          status: invoice.status,
          amount: Number(invoice.amount),
          paidAmount:
            invoice.paidAmount === null ? null : Number(invoice.paidAmount),
          dueDate: invoice.dueDate.toISOString().slice(0, 10),
        }
      : null;

  return {
    provider: key,
    competence: chosen,
    status: reconciled ? "CONCILIADO" : "FECHADO",
    availableCompetences: available,
    summary: compareForecastToReal(
      fromCents(forecast),
      real === null ? null : fromCents(real),
    ),
    payable,
    canReconcile:
      !reconciled &&
      (provider.profile.realCost.kind === "SUBSCRIPTION" ||
        payable?.status === "PAID"),
    canClose: false,
    lines: rows
      .map((row) => ({
        clientId: row.clientId,
        clientName: row.client.companyName,
        featureKey: row.featureKey,
        toolName: row.externalAddon.commercialName,
        billingMode: row.billingMode,
        unitDays: Number(row.unitDays),
        activeDays: row.activeDays,
        offDays: row.offDays,
        daysInMonth: row.daysInMonth,
        unitCostSnapshot: Number(row.unitCostSnapshot),
        forecastAmount: Number(row.forecastAmount),
        realAmount: row.realAmount === null ? null : Number(row.realAmount),
        linkEstimated: row.linkEstimated,
      }))
      .sort(
        (a, b) =>
          a.clientName.localeCompare(b.clientName, "pt-BR") ||
          a.toolName.localeCompare(b.toolName, "pt-BR"),
      ),
    overheadBRL: fromCents(frozenOverheadCents(rows)),
    trialDaysByLine: {},
    notAccrued: [],
  };
}

/** Relatório da competência do Bolten (4D.2) — o formato de sempre. */
export async function getCompetenceReport(
  scope: BoltenAccrualScope,
  competence: string | null,
  options: { now?: Date; timeZone?: string } = {},
): Promise<CompetenceReport> {
  const report = await getProviderCompetenceReport(
    scope,
    BOLTEN,
    competence,
    options,
  );
  return {
    competence: report.competence,
    status: report.status,
    availableCompetences: report.availableCompetences,
    summary: report.summary,
    payable: report.payable,
    canReconcile: report.canReconcile,
    canClose: report.canClose,
    lines: report.lines,
  };
}

/** A fatura está presa a uma competência conciliada? (Financeiro bloqueia edição.) */
export async function isInvoiceLockedByBoltenCompetence(
  db: Db,
  invoiceId: string,
): Promise<boolean> {
  // De QUALQUER provider: conta real conciliada é imutável.
  const row = await db.externalAddonCostAccrual.findFirst({
    where: { realPayableInvoiceId: invoiceId, reconciledAt: { not: null } },
    select: { id: true },
  });
  return row !== null;
}

/** Fecha a competência anterior do Bolten (cron mensal, 4D.2). */
export async function closePreviousCompetence(
  scope: BoltenAccrualScope,
  now: Date = new Date(),
): Promise<CloseCompetenceResult> {
  const timeZone = await operationTimeZone();
  return closeBoltenCompetence(scope, competenceToClose(now, timeZone), {
    now,
    timeZone,
  });
}
