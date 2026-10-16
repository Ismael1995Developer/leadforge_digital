/**
 * Apuração mensal do custo Bolten (PR 4D.2) — leitura e gravação.
 *
 * `ExternalAddonCostAccrual` é ANALÍTICO: não é Invoice, não é PAYABLE e não
 * entra no lucro realizado. O custo REAL é a Invoice PAYABLE da competência
 * (ferramenta "Repasse Bolten"), uma por mês, que o admin ajusta ao valor
 * cobrado e paga pelo Financeiro. A conciliação rateia esse total entre as
 * linhas, congela a competência e a aponta para a conta real.
 *
 * Ciclo: EM ANDAMENTO (ao vivo, nada gravado) → FECHADO (linhas gravadas,
 * refeitas a cada fechamento) → CONCILIADO (`lockedAt`: nunca mais reescrita).
 *
 * Locks (`pg_advisory_xact_lock`), sempre nesta ordem: 1) ferramenta Repasse
 * do tenant+espaço (só o fechamento: impede duas "Repasse Bolten"); 2) a
 * competência. Nenhuma chamada externa; nada aqui chama a Bolten.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@/lib/api-errors";
import { recordCommercialEventTx } from "@/lib/comercial/eventos";
import { operationTimeZone } from "@/lib/ciclo-vida/repository";
import { listBoltenOffPeriods } from "@/lib/bolten-acoes/repository";
import { BOLTEN_PROVIDER, isBoltenFeatureKey } from "./bolten-catalog";
import { externalAddonUnitCost } from "./pricing";
import {
  allocateRealCost,
  competenceToClose,
  compareForecastToReal,
  computeBoltenAccruals,
  fromCents,
  isValidCompetence,
  monthOfCompetence,
  toCents,
  type AccrualEntitlementInput,
  type AccrualLine,
  type AccrualToolInput,
  type AccrualWindow,
  type CompetenceComparison,
} from "./bolten-cost-accrual";
import { forecastMonthFor } from "./bolten-cost-forecast";
import { LIVE_CONTRACT_OR_SITE_PACKAGE } from "./entitlement-origin";
import { loadBoltenLinkWindows } from "./bolten-link-history";
import {
  BOLTEN_REPASSE_CATEGORY,
  BOLTEN_REPASSE_TOOL_NAME,
} from "./bolten-repasse";

type Db = PrismaClient | Prisma.TransactionClient;

export interface BoltenAccrualScope {
  tenantId: string;
  space: string;
}

// ---------------------------------------------------------------------------
// Leitura da entrada (somente SELECT)
// ---------------------------------------------------------------------------

/**
 * Apuração calculada do mês: o que o fechamento gravaria. SOMENTE LEITURA.
 * Histórico: o vínculo é a janela `createdAt`…`deletedAt` da integração
 * Bolten do cliente (a linha é reaproveitada; ver riscos no doc).
 */
export async function computeCompetenceLines(
  scope: BoltenAccrualScope,
  competence: string,
  timeZone: string,
): Promise<AccrualLine[]> {
  const month = monthOfCompetence(competence);

  const addons = await prisma.externalAddon.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      provider: BOLTEN_PROVIDER,
    },
    select: {
      id: true,
      featureKey: true,
      commercialName: true,
      costAmount: true,
      exchangeRateToBRL: true,
      costBillingMode: true,
      capacityUnits: true,
    },
  });
  const tools: AccrualToolInput[] = [];
  for (const addon of addons) {
    if (!isBoltenFeatureKey(addon.featureKey)) continue;
    if (
      addon.costBillingMode !== "PER_UNIT_MONTHLY" &&
      addon.costBillingMode !== "PER_CLIENT_MONTHLY"
    ) {
      continue;
    }
    tools.push({
      externalAddonId: addon.id,
      featureKey: addon.featureKey,
      commercialName: addon.commercialName,
      billingMode: addon.costBillingMode,
      unitCostBRL: externalAddonUnitCost(
        Number(addon.costAmount) * Number(addon.exchangeRateToBRL),
        {
          costBillingMode: addon.costBillingMode,
          capacityUnits: addon.capacityUnits,
        },
      ),
    });
  }
  if (tools.length === 0) return [];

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
  if (rows.length === 0) return [];

  const entitlements: AccrualEntitlementInput[] = rows.map((row) => ({
    clientId: row.clientId,
    clientName: row.client.companyName,
    featureKey: row.featureKey,
    quantity: Number(row.quantity),
    startedAt: row.startedAt,
    endedAt: row.endedAt,
  }));
  const clientIds = [...new Set(entitlements.map((e) => e.clientId))];

  // Janelas de vínculo vêm do histórico append-only (evento) e, antes dele, da
  // linha de ClientIntegration marcada como estimada.
  const linkWindowsByClient = await loadBoltenLinkWindows(scope, clientIds);

  // Períodos OFF das ações confirmadas (4B), com o PROJETO a que pertencem —
  // desligar o projeto A não desliga o B depois de uma troca. Só por cliente
  // deste tenant/espaço: ações de outro projeto/cliente não entram.
  const offWindowsByClient = new Map<string, AccrualWindow[]>();
  for (const clientId of clientIds) {
    if (!linkWindowsByClient.has(clientId)) continue;
    const periods = await listBoltenOffPeriods({ ...scope, clientId });
    if (periods.length === 0) continue;
    offWindowsByClient.set(
      clientId,
      periods.map((period) => ({
        startedAt: period.offFrom,
        endedAt: period.offUntil,
        projectId: period.externalProjectId,
      })),
    );
  }

  return computeBoltenAccruals({
    month,
    timeZone,
    tools,
    entitlements,
    linkWindowsByClient,
    offWindowsByClient,
  });
}

// ---------------------------------------------------------------------------
// Locks
// ---------------------------------------------------------------------------

async function lockRepasseTool(
  tx: Prisma.TransactionClient,
  scope: BoltenAccrualScope,
): Promise<void> {
  const key = `bolten-repasse-tool:${scope.tenantId}:${scope.space}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

async function lockCompetence(
  tx: Prisma.TransactionClient,
  scope: BoltenAccrualScope,
  competence: string,
): Promise<void> {
  const key = `bolten-accrual:${scope.tenantId}:${scope.space}:${competence}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

// ---------------------------------------------------------------------------
// Ferramenta e conta a pagar da competência
// ---------------------------------------------------------------------------

/**
 * "Repasse Bolten": reaproveita a existente (mais antiga, não excluída);
 * senão cria INATIVA e sem custo. Inativa de propósito: o módulo
 * Ferramentas só gera a série recorrente de ferramenta ATIVA — e essa série
 * entraria no custo/hora do Precifica. A conta real é lançada por competência,
 * NÃO recorrente, pela apuração. Chamar sob `lockRepasseTool`.
 */
async function ensureRepasseTool(
  tx: Prisma.TransactionClient,
  scope: BoltenAccrualScope,
): Promise<{ id: string }> {
  const existing = await tx.tool.findFirst({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      deletedAt: null,
      name: { equals: BOLTEN_REPASSE_TOOL_NAME, mode: "insensitive" },
    },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (existing) return existing;
  return tx.tool.create({
    data: {
      tenantId: scope.tenantId,
      space: scope.space,
      name: BOLTEN_REPASSE_TOOL_NAME,
      category: BOLTEN_REPASSE_CATEGORY,
      cost: 0,
      cycle: "MONTHLY",
      active: false,
      notes:
        "Âncora da conta a pagar do repasse mensal à Bolten (PR 4D.2). Uma conta por competência, lançada pela apuração; não gera série recorrente.",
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
 * Fecha (CONGELA) a competência: grava as linhas JÁ travadas (`lockedAt`) e
 * garante UMA conta a pagar "Repasse Bolten". Dali em diante o previsto não é
 * recalculado — mudar ExternalAddon, entitlement ou vínculo depois não altera o
 * passado. Fechar de novo é idempotente: só mantém a conta (lado "real"),
 * nunca toca o previsto. Só fecha mês já encerrado; o corrente é ao vivo.
 * Concorrência: lock por competência.
 */
export async function closeBoltenCompetence(
  scope: BoltenAccrualScope,
  competence: string,
  options: { now?: Date; timeZone?: string } = {},
): Promise<CloseCompetenceResult> {
  if (!isValidCompetence(competence)) {
    throw new BadRequestError("Competência inválida (use AAAA-MM).");
  }
  const timeZone = options.timeZone ?? (await operationTimeZone());
  const now = options.now ?? new Date();
  if (competence >= forecastMonthFor(now, timeZone).competencia) {
    throw new BadRequestError(
      "A competência ainda está em andamento: o fechamento só vale depois do fim do mês.",
    );
  }

  // Só calcula se ainda não estiver congelada (a checagem decisiva é a de
  // dentro da transação, sob o lock).
  const alreadyFrozen =
    (await prisma.externalAddonCostAccrual.count({
      where: { ...scope, competence, lockedAt: { not: null } },
    })) > 0;
  const lines = alreadyFrozen
    ? []
    : await computeCompetenceLines(scope, competence, timeZone);

  return prisma.$transaction(
    async (tx) => {
      await lockRepasseTool(tx, scope);
      await lockCompetence(tx, scope, competence);

      const current = await tx.externalAddonCostAccrual.findMany({
        where: { ...scope, competence },
        select: {
          id: true,
          clientId: true,
          externalAddonId: true,
          lockedAt: true,
          reconciledAt: true,
          forecastAmount: true,
          realPayableInvoiceId: true,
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
        if (!reconciled && forecastCents > 0) {
          // Lado "real" apenas: conta cancelada/excluída é refeita e religada.
          payableInvoiceId = await ensureCompetencePayable(tx, scope, {
            competence,
            knownInvoiceId,
            forecastCents,
          });
          // Só escreve se a conta mudou: fechar de novo não toca em nada.
          if (payableInvoiceId !== knownInvoiceId) {
            await tx.externalAddonCostAccrual.updateMany({
              where: { ...scope, competence, reconciledAt: null },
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
          featureKey: line.featureKey,
          billingMode: line.billingMode,
          unitDays: line.unitDays,
          activeDays: line.activeDays,
          offDays: line.offDays,
          daysInMonth: line.daysInMonth,
          unitCostSnapshot: line.unitCostSnapshot,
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
        payableInvoiceId = await ensureCompetencePayable(tx, scope, {
          competence,
          knownInvoiceId,
          forecastCents,
        });
        await tx.externalAddonCostAccrual.updateMany({
          where: { ...scope, competence, reconciledAt: null },
          data: { realPayableInvoiceId: payableInvoiceId },
        });
        await recordCommercialEventTx(tx, {
          tenantId: scope.tenantId,
          space: scope.space,
          type: "bolten.cost_competence_closed",
          message: `Apuração Bolten de ${competence} fechada (previsto ${fromCents(forecastCents).toFixed(2)}).`,
          invoiceId: payableInvoiceId,
          metadata: {
            competence,
            lines: lines.length,
            forecastCents,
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

/**
 * Uma conta a pagar viva por competência. Já ligada e viva (não excluída nem
 * cancelada) → reaproveita; senão cria a PROVISÓRIA com o previsto — o admin a
 * ajusta ao valor cobrado pela Bolten e a paga pelo Financeiro.
 */
async function ensureCompetencePayable(
  tx: Prisma.TransactionClient,
  scope: BoltenAccrualScope,
  input: {
    competence: string;
    knownInvoiceId: string | null;
    forecastCents: number;
  },
): Promise<string | null> {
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
  const tool = await ensureRepasseTool(tx, scope);
  const created = await tx.invoice.create({
    data: {
      tenantId: scope.tenantId,
      space: scope.space,
      type: "PAYABLE",
      description: `${BOLTEN_REPASSE_TOOL_NAME} — competência ${input.competence}`,
      amount: fromCents(input.forecastCents),
      dueDate: provisionalDueDate(input.competence),
      status: "PENDING",
      // NÃO recorrente: série recorrente sem cliente entraria no custo/hora do
      // Precifica e seria clonada pelo motor genérico.
      recurring: false,
      toolId: tool.id,
      category: BOLTEN_REPASSE_CATEGORY,
      notes:
        "Valor PROVISÓRIO (previsto da apuração). Ajuste ao valor cobrado pela Bolten e marque como paga; depois concilie a competência.",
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

/**
 * Concilia a competência com a conta a pagar real (já PAGA no Financeiro):
 * rateia o total real entre as linhas por previsto, exatamente em centavos, e
 * acrescenta SÓ o realizado (`realAmount`, `realPayableInvoiceId`,
 * `reconciledAt`). O previsto já está congelado desde o fechamento e não é
 * tocado. Idempotente.
 */
export async function reconcileBoltenCompetence(
  scope: BoltenAccrualScope,
  competence: string,
  options: { now?: Date } = {},
): Promise<ReconcileResult> {
  if (!isValidCompetence(competence)) {
    throw new BadRequestError("Competência inválida (use AAAA-MM).");
  }
  const now = options.now ?? new Date();

  return prisma.$transaction(
    async (tx) => {
      await lockCompetence(tx, scope, competence);
      const rows = await tx.externalAddonCostAccrual.findMany({
        where: { ...scope, competence },
        orderBy: [{ clientId: "asc" }, { externalAddonId: "asc" }],
      });
      if (rows.length === 0) {
        throw new NotFoundError("Competência sem apuração fechada.");
      }
      const invoiceId =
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
          payableInvoiceId: invoiceId ?? "",
          lines: rows.length,
        };
      }
      if (rows.some((row) => row.lockedAt === null)) {
        throw new ConflictError(
          "A competência ainda não foi fechada. Feche a apuração antes de conciliar.",
        );
      }
      if (!invoiceId) {
        throw new ConflictError(
          "A competência não tem conta a pagar da Bolten. Feche a apuração de novo.",
        );
      }
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, ...scope, type: "PAYABLE", deletedAt: null },
        select: { id: true, status: true, amount: true, paidAmount: true },
      });
      if (!invoice || invoice.status === "CANCELLED") {
        throw new ConflictError(
          "A conta a pagar da competência não está mais disponível. Feche a apuração de novo.",
        );
      }
      if (invoice.status !== "PAID") {
        throw new ConflictError(
          "Marque a conta a pagar da Bolten como paga no Financeiro antes de conciliar.",
        );
      }

      const realCents = toCents(Number(invoice.paidAmount ?? invoice.amount));
      const shares = allocateRealCost(
        realCents,
        rows.map((row) => ({
          key: row.id,
          weightCents: toCents(Number(row.forecastAmount)),
        })),
      );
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
      await recordCommercialEventTx(tx, {
        tenantId: scope.tenantId,
        space: scope.space,
        type: "bolten.cost_competence_reconciled",
        message: `Apuração Bolten de ${competence} conciliada com a conta a pagar (real ${fromCents(realCents).toFixed(2)}).`,
        invoiceId: invoice.id,
        metadata: { competence, realCents, forecastCents, lines: rows.length },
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

export async function getCompetenceReport(
  scope: BoltenAccrualScope,
  competence: string | null,
  options: { now?: Date; timeZone?: string } = {},
): Promise<CompetenceReport> {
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
    where: scope,
    distinct: ["competence"],
    select: { competence: true },
    orderBy: { competence: "desc" },
    take: 36,
  });
  const available = [
    ...new Set([current, ...distinct.map((row) => row.competence)]),
  ].sort((a, b) => (a < b ? 1 : -1));

  const rows = await prisma.externalAddonCostAccrual.findMany({
    where: { ...scope, competence: chosen },
    include: {
      client: { select: { companyName: true } },
      externalAddon: { select: { commercialName: true } },
    },
  });

  // EM ANDAMENTO = sem fechamento (nada congelado): ao vivo, pode mudar. Linha
  // sem `lockedAt` não é fechamento e nunca é mostrada como "Fechado".
  const frozen = rows.length > 0 && rows.every((row) => row.lockedAt !== null);
  if (!frozen) {
    const live = await computeCompetenceLines(scope, chosen, timeZone);
    const forecast = live.reduce((s, l) => s + toCents(l.forecastAmount), 0);
    return {
      competence: chosen,
      status: "EM_ANDAMENTO",
      availableCompetences: available,
      summary: compareForecastToReal(fromCents(forecast), null),
      payable: null,
      canReconcile: false,
      canClose: chosen < current && live.length > 0,
      lines: live.map((line) => ({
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
    competence: chosen,
    status: reconciled ? "CONCILIADO" : "FECHADO",
    availableCompetences: available,
    summary: compareForecastToReal(
      fromCents(forecast),
      real === null ? null : fromCents(real),
    ),
    payable,
    canReconcile: !reconciled && payable?.status === "PAID",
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
  };
}

/** A fatura está presa a uma competência conciliada? (Financeiro bloqueia edição.) */
export async function isInvoiceLockedByBoltenCompetence(
  db: Db,
  invoiceId: string,
): Promise<boolean> {
  const row = await db.externalAddonCostAccrual.findFirst({
    where: { realPayableInvoiceId: invoiceId, reconciledAt: { not: null } },
    select: { id: true },
  });
  return row !== null;
}

/** Fecha a competência anterior de TODOS os espaços (cron mensal). */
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
