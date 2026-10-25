/**
 * Acúmulo de competências ainda não faturadas.
 *
 * Regra permanente (nenhum mês ou ano fixo): toda competência com valor
 * faturável ainda não faturado — chamado encerrado, projeto pela data da
 * sessão, taxas fixas — continua devida e entra no próximo ciclo. Aqui só
 * se COMPÕE o motor existente (`collectTimeItems`/`collectFeeItems` +
 * `createBillingRun`); não há segundo cálculo.
 *
 * Limites deliberados:
 * - cria apenas DRAFT; finalizar e cobrar continuam ações explícitas;
 * - nunca toca num DRAFT em revisão (aparece como `DRAFT_IN_REVIEW`);
 * - nunca incorpora fatura já emitida e não paga (isso é consolidação
 *   aprovada, outra atividade);
 * - item já faturado (claim ativo) nunca reaparece.
 */

import { BadRequestError } from "@/lib/api-errors";
import { dayKeyInZone } from "@/lib/usuarios/classify-hours";
import { collectFeeItems, collectTimeItems, type Db } from "./collect";
import { resolveBillingPeriod } from "./period";
import {
  createBillingRun,
  MAX_RUNS_PER_INVOICE,
  type BillingActor,
} from "./repository";
import type { HourlyBillingScope } from "./types";

export interface PendingCompetence {
  /** AAAA-MM no fuso da empresa. */
  month: string;
  startDate: string;
  endDate: string;
  /** Itens faturáveis ainda não faturados (horas + taxas fixas). */
  itemCount: number;
  amountCents: number;
  /** Situação do fechamento que já cobre esta competência, se houver. */
  existing: null | {
    runId: string;
    status: "DRAFT" | "FINALIZED";
    invoiceId: null;
  };
}

/** Teto da janela do acúmulo: 24 competências (= teto de uma fatura). */
export const MAX_ACCUMULATE_MONTHS = 24;

function monthsBetween(fromDate: string, beforeDate: string): number {
  const [fy, fm] = fromDate.split("-").map(Number);
  const [ty, tm] = beforeDate.split("-").map(Number);
  return (ty - fy) * 12 + (tm - fm);
}

function monthBounds(month: string): { startDate: string; endDate: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    startDate: `${month}-01`,
    endDate: `${month}-${String(last).padStart(2, "0")}`,
  };
}

/**
 * Competências (meses locais) com valor ainda não faturado, de qualquer data
 * até `beforeDate` (exclusiva, AAAA-MM-DD local). Mais antigas primeiro.
 */
export async function findPendingCompetences(
  db: Db,
  scope: HourlyBillingScope,
  input: {
    clientId: string;
    /** Início explícito (AAAA-MM-DD local, inclusive). Nada de "desde sempre". */
    fromDate: string;
    beforeDate: string;
    timezone: string;
  },
): Promise<PendingCompetence[]> {
  if (input.fromDate >= input.beforeDate) {
    throw new BadRequestError("A data inicial precisa ser anterior à final.");
  }
  if (monthsBetween(input.fromDate, input.beforeDate) > MAX_ACCUMULATE_MONTHS) {
    throw new BadRequestError(
      `A janela do acúmulo é de no máximo ${MAX_ACCUMULATE_MONTHS} meses.`,
    );
  }
  const start = resolveBillingPeriod(
    input.fromDate,
    input.fromDate,
    input.timezone,
  ).periodStart;
  const end = resolveBillingPeriod(
    input.beforeDate,
    input.beforeDate,
    input.timezone,
  ).periodStart;
  const filters = {
    tenantId: scope.tenantId,
    space: scope.space,
    clientId: input.clientId,
    periodStart: start,
    periodEnd: end,
  };
  const [timeItems, feeItems] = await Promise.all([
    collectTimeItems(db, filters),
    collectFeeItems(db, filters),
  ]);

  // Fechamentos ativos ainda sem fatura (DRAFT em revisão, FINALIZED): as
  // fontes deles estão "claimed", mas a competência continua pendente de
  // cobrança. INVOICED/CANCELLED não entram: o primeiro já cobrou, o
  // segundo liberou as fontes.
  const openRuns = await db.billingRun.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: input.clientId,
      status: { in: ["DRAFT", "FINALIZED"] },
      invoiceId: null,
    },
    select: { id: true, status: true },
  });
  const openById = new Map(openRuns.map((r) => [r.id, r]));

  interface Acc {
    count: number;
    cents: number;
    runs: Map<string, "DRAFT" | "FINALIZED">;
  }
  const byMonth = new Map<string, Acc>();
  const add = (at: Date, cents: number, claimedRunId: string | null) => {
    const open = claimedRunId ? openById.get(claimedRunId) : undefined;
    if (claimedRunId && !open) return; // já faturado: nunca reaparece
    const month = dayKeyInZone(at, input.timezone).slice(0, 7);
    const acc = byMonth.get(month) ?? {
      count: 0,
      cents: 0,
      runs: new Map<string, "DRAFT" | "FINALIZED">(),
    };
    acc.count += 1;
    acc.cents += cents;
    if (open) acc.runs.set(open.id, open.status as "DRAFT" | "FINALIZED");
    byMonth.set(month, acc);
  };
  for (const item of timeItems) {
    if (item.priced.status !== "BILLABLE") continue;
    const at =
      item.sourceType === "TICKET_TIME" && item.ticketClosedAt
        ? item.ticketClosedAt
        : item.startedAt;
    add(at, item.priced.amountCents ?? 0, item.claimedRunId);
  }
  for (const fee of feeItems) {
    add(fee.occurredAt, fee.amountCents, fee.claimedRunId);
  }

  return [...byMonth.keys()].sort().map((month) => {
    const { startDate, endDate } = monthBounds(month);
    const acc = byMonth.get(month) as Acc;
    // Um mês coberto por mais de um fechamento é raro; mostra o mais
    // restritivo (DRAFT em revisão) para ninguém emitir por cima.
    const entries = [...acc.runs.entries()];
    const pick =
      entries.find(([, st]) => st === "DRAFT") ?? entries[0] ?? undefined;
    return {
      month,
      startDate,
      endDate,
      itemCount: acc.count,
      amountCents: acc.cents,
      existing: pick
        ? { runId: pick[0], status: pick[1], invoiceId: null as null }
        : null,
    };
  });
}

export interface AccumulateResult {
  /** Fechamentos DRAFT criados agora, um por competência. */
  created: Array<{ month: string; runId: string }>;
  /** Competências que já tinham fechamento (nada foi alterado). */
  existing: Array<{
    month: string;
    runId: string;
    status: "DRAFT" | "FINALIZED";
  }>;
  /** Competências deixadas de fora por passar do teto de uma fatura. */
  deferred: string[];
}

/** Teto de competências tratadas por chamada (= teto de uma fatura). */
export const MAX_COMPETENCES_PER_CALL = MAX_RUNS_PER_INVOICE;

/**
 * Cria o DRAFT de cada competência pendente que ainda não tem fechamento,
 * da mais antiga para a mais nova. Idempotente: repetir não duplica (a
 * competência já coberta aparece em `existing`). Nunca finaliza nem cobra.
 */
export async function accumulatePendingCompetences(
  db: Db,
  scope: HourlyBillingScope,
  actor: BillingActor,
  input: {
    clientId: string;
    fromDate: string;
    beforeDate: string;
    timezone: string;
  },
): Promise<AccumulateResult> {
  const pending = await findPendingCompetences(db, scope, input);
  const result: AccumulateResult = { created: [], existing: [], deferred: [] };
  for (const p of pending) {
    if (p.existing) {
      result.existing.push({
        month: p.month,
        runId: p.existing.runId,
        status: p.existing.status,
      });
      continue;
    }
    if (result.created.length >= MAX_COMPETENCES_PER_CALL) {
      result.deferred.push(p.month);
      continue;
    }
    const run = await createBillingRun(
      scope,
      { clientId: input.clientId, startDate: p.startDate, endDate: p.endDate },
      actor,
    );
    if (run) result.created.push({ month: p.month, runId: run.id });
  }
  return result;
}
