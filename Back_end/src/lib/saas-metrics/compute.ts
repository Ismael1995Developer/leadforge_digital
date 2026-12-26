/**
 * Métricas financeiras do SaaS (Feature-020.2). Parte PURA: recebe fatos já
 * lidos do banco e devolve números. Sem banco, sem relógio (o `now` entra por
 * parâmetro), em centavos inteiros.
 *
 * Definições (documentadas porque métrica sem definição engana):
 *  - **Contrato**: uma assinatura real ou uma concessão simulada da equipe,
 *    de um pacote pago (Plus ou Premium).
 *  - **MRR**: soma do valor mensal equivalente (anual ÷ 12) dos contratos que
 *    ainda pagam: `active`, `past_due` e `cancel_at_period_end`. Contrato
 *    `read_only`/`suspended` não conta (o cliente não está usando nem pagando).
 *  - **ARR**: MRR × 12.
 *  - **Churn de logos**: contratos encerrados na janela ÷ contratos que
 *    existiam no início da janela. **Churn de receita**: o MRR dos encerrados ÷
 *    o MRR do início. Sem base no início, o percentual é `null` (não 0).
 *  - **Crescimento**: contratos novos por mês, últimos 6 meses.
 *  - **Inadimplência**: contratos `past_due`/`read_only`/`suspended` e o valor
 *    das cobranças abertas já vencidas.
 *  - **Simulado**: enquanto a cobrança está desligada, os números vêm de preço
 *    de teste × pacotes concedidos pela equipe; a tela marca isso.
 */

import type { SaasMetrics, SaasMetricsContract } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Estados em que o contrato ainda paga e portanto entra no MRR. */
export const REVENUE_STATUSES = new Set<SaasMetricsContract["status"]>([
  "active",
  "past_due",
  "cancel_at_period_end",
]);
const DELINQUENT_STATUSES = new Set<SaasMetricsContract["status"]>([
  "past_due",
  "read_only",
  "suspended",
]);

export interface ChargeFact {
  amountCents: number;
  /** Só `open` vencida conta como inadimplência. */
  status: string;
  dueAt: Date;
}

export interface MetricsFacts {
  contracts: readonly SaasMetricsContract[];
  charges: readonly ChargeFact[];
  now: Date;
  windowDays?: number;
  months?: number;
}

const pct = (part: number, whole: number): number | null =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;

function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Contrato que existia (não tinha começado a acabar) num instante. */
function existedAt(c: SaasMetricsContract, at: Date): boolean {
  return (
    c.startedAt.getTime() <= at.getTime() &&
    (c.endedAt === null || c.endedAt.getTime() > at.getTime())
  );
}

const mrrOf = (list: readonly SaasMetricsContract[]) =>
  list.reduce((sum, c) => sum + (c.monthlyCents ?? 0), 0);

export function computeSaasMetrics(facts: MetricsFacts): SaasMetrics {
  const windowDays = facts.windowDays ?? 30;
  const months = facts.months ?? 6;
  const { now } = facts;
  const start = new Date(now.getTime() - windowDays * DAY_MS);

  const paying = facts.contracts.filter(
    (c) => REVENUE_STATUSES.has(c.status) && c.monthlyCents !== null,
  );
  const mrrCents = mrrOf(paying);

  const byPackage = {
    free: { count: 0, mrrCents: 0 },
    plus: { count: 0, mrrCents: 0 },
    premium: { count: 0, mrrCents: 0 },
  };
  for (const c of paying) {
    byPackage[c.packageCode].count += 1;
    byPackage[c.packageCode].mrrCents += c.monthlyCents ?? 0;
  }

  // Base do início da janela: quem já existia e ainda não tinha acabado.
  const atStart = facts.contracts.filter((c) => existedAt(c, start));
  const churned = atStart.filter(
    (c) =>
      c.endedAt !== null &&
      c.endedAt.getTime() > start.getTime() &&
      c.endedAt.getTime() <= now.getTime(),
  );
  const mrrStartCents = mrrOf(atStart);
  const churnedMrrCents = mrrOf(churned);

  // Crescimento: contratos novos por mês (UTC), do mais antigo ao atual.
  const growthKeys: string[] = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    growthKeys.push(
      monthKey(
        new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)),
      ),
    );
  }
  const growth = growthKeys.map((month) => ({
    month,
    newContracts: facts.contracts.filter((c) => monthKey(c.startedAt) === month)
      .length,
  }));

  const overdue = facts.charges.filter(
    (c) => c.status === "open" && c.dueAt.getTime() < now.getTime(),
  );

  const revenuePerOrganization = paying
    .map((c) => ({
      organizationId: c.organizationId,
      organizationName: c.organizationName,
      packageCode: c.packageCode,
      monthlyCents: c.monthlyCents ?? 0,
      status: c.status,
      simulated: c.simulated,
    }))
    .sort(
      (a, b) =>
        b.monthlyCents - a.monthlyCents ||
        a.organizationName.localeCompare(b.organizationName, "pt-BR"),
    );

  const payingOrganizations = new Set(paying.map((c) => c.organizationId)).size;

  return {
    generatedAt: now.toISOString(),
    windowDays,
    simulated: facts.contracts.some((c) => c.simulated),
    mrrCents,
    arrCents: mrrCents * 12,
    mrrStartCents,
    mrrChangePercent:
      mrrStartCents > 0
        ? Math.round(((mrrCents - mrrStartCents) / mrrStartCents) * 1000) / 10
        : null,
    payingOrganizations,
    arpaCents:
      payingOrganizations > 0
        ? Math.round(mrrCents / payingOrganizations)
        : null,
    byPackage,
    churn: {
      startCount: atStart.length,
      churnedCount: churned.length,
      churnedMrrCents,
      logoPercent: pct(churned.length, atStart.length),
      revenuePercent: pct(churnedMrrCents, mrrStartCents),
    },
    growth,
    delinquency: {
      contracts: facts.contracts.filter((c) =>
        DELINQUENT_STATUSES.has(c.status),
      ).length,
      overdueCharges: overdue.length,
      overdueCents: overdue.reduce((sum, c) => sum + c.amountCents, 0),
    },
    revenuePerOrganization,
    // IA é bloqueada por política para todo tenant SaaS (Feature-017.4c): o
    // custo é zero por construção. O registro de uso entra quando a IA virar
    // complemento (D16); até lá não há o que medir. Sem custo cadastrado, a
    // margem não é calculada: mostrar 100% enganaria.
    aiCostCents: 0,
    marginPercent: null,
  };
}
