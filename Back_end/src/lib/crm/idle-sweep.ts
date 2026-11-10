/**
 * Varredura de negócios parados (CRM Fase 6 — regras comerciais). Dispara a
 * automação "deal-idle" (n8n) pros mesmos casos que o Radar já sinaliza no
 * painel (lib/dashboard/radar.ts): lead sem contato ≥7 dias, proposta/
 * negociação sem resposta ≥3 dias — mesmos limiares, importados de lá pra
 * não haver dois critérios divergentes de "parado". Pensada pra rodar 1x/dia
 * via /api/cron/crm-inatividade (mesmo padrão do /api/cron/comercial-expiracao).
 */

import { prisma } from "@backend/lib/prisma";
import { isSpaceId, type SpaceId } from "@backend/lib/spaces/config";
import { TERMINAL_STAGES } from "@backend/lib/crm/types";
import { STALE_HOT_DAYS, IDLE_LEAD_DAYS } from "@backend/lib/dashboard/radar";
import { triggerAutomationsByType } from "@backend/lib/automacoes/repository";
import { DEAL_IDLE_AUTOMATION_TYPE } from "@backend/lib/automacoes/types";

const TENANT_ID = "leadforge";

export interface DealIdleSweepResult {
  notified: number;
  errors: string[];
}

function daysSince(date: Date, now: Date): number {
  return Math.floor((now.getTime() - date.getTime()) / 86_400_000);
}

export async function runDealIdleSweep(
  now: Date = new Date(),
): Promise<DealIdleSweepResult> {
  const deals = await prisma.deal.findMany({
    where: {
      tenantId: TENANT_ID,
      deletedAt: null,
      stage: { notIn: TERMINAL_STAGES },
      nextActionAt: null,
      // Feature-018.2: negócio SaaS (CRM "SaaS Gestão") fica parado por
      // natureza e nunca aciona a automação da agência.
      saasOrganizationId: null,
    },
    select: {
      id: true,
      title: true,
      space: true,
      stage: true,
      updatedAt: true,
      client: { select: { companyName: true } },
    },
  });

  const idleDeals = deals
    .map((d) => ({ ...d, idleDays: daysSince(d.updatedAt, now) }))
    .filter((d) => {
      const isStaleHot =
        (d.stage === "PROPOSAL_SENT" || d.stage === "NEGOTIATION") &&
        d.idleDays >= STALE_HOT_DAYS;
      const isIdleLead =
        (d.stage === "NEW_LEAD" ||
          d.stage === "CONTACTED" ||
          d.stage === "DIAGNOSIS") &&
        d.idleDays >= IDLE_LEAD_DAYS;
      return (isStaleHot || isIdleLead) && isSpaceId(d.space);
    });

  // `triggerAutomationsByType` já é best-effort (nunca lança), mas
  // `allSettled` em vez de `all`: um cron diário não pode perder a contagem
  // dos outros negócios só porque um deu uma exceção inesperada. Disparado
  // em paralelo — 1-a-1 somaria N×10s (timeout do webhook) e estouraria o
  // maxDuration da rota com muitos negócios parados.
  const settled = await Promise.allSettled(
    idleDeals.map((d) =>
      triggerAutomationsByType(d.space as SpaceId, DEAL_IDLE_AUTOMATION_TYPE, {
        dealId: d.id,
        title: d.title,
        clientName: d.client?.companyName ?? null,
        stage: d.stage,
        idleDays: d.idleDays,
      }),
    ),
  );

  const result: DealIdleSweepResult = { notified: 0, errors: [] };
  settled.forEach((s, i) => {
    if (s.status === "fulfilled") {
      if (s.value > 0) result.notified++;
    } else {
      result.errors.push(`negócio ${idleDeals[i].id}: ${s.reason}`);
    }
  });
  return result;
}
