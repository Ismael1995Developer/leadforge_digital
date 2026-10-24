/**
 * Ciclo de vida das campanhas pagas gerenciadas por automação (Fase 2).
 * Regras: criação SEMPRE pausada (o N8N cria a campanha pausada na plataforma),
 * validação de orçamento contra o teto do cliente (Client.budgetLimitMonthly),
 * e ativação MANUAL (aprovação). Cada transição dispara a automação N8N da
 * categoria correspondente; o N8N devolve o id externo por
 * /api/webhooks/n8n (type "campaign.created"). Ver lib/integracoes/ingest.
 *
 * lifecycle NULL = campanha manual do controle diário (fora deste fluxo).
 */

import { prisma } from "@backend/lib/prisma";
import { NotFoundError, BadRequestError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { triggerAutomationsByType } from "@backend/lib/automacoes/repository";
import {
  CAMPAIGN_CREATE_AUTOMATION_TYPE,
  CAMPAIGN_ACTIVATE_AUTOMATION_TYPE,
  CAMPAIGN_PAUSE_AUTOMATION_TYPE,
} from "@backend/lib/automacoes/types";
import { daysInMonth } from "./constants";
import { getCampaign } from "./repository";
import type { AdCampaignDTO } from "./types";

const TENANT_ID = "leadforge";

const brl = (n: number) =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/**
 * Garante que a verba mensal comprometida (soma de verba diária × dias das
 * campanhas PENDING_APPROVAL/ACTIVE do mês, incluindo a alvo) não ultrapassa o
 * teto do cliente. Sem teto definido → não valida.
 */
async function assertBudgetOk(
  clientId: string,
  year: number,
  month: number,
  targetId: string,
): Promise<void> {
  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId: TENANT_ID },
    select: { budgetLimitMonthly: true },
  });
  const limit = client?.budgetLimitMonthly
    ? Number(client.budgetLimitMonthly)
    : null;
  if (!limit || limit <= 0) return;

  const days = daysInMonth(year, month);
  const rows = await prisma.adCampaign.findMany({
    where: {
      tenantId: TENANT_ID,
      clientId,
      periodYear: year,
      periodMonth: month,
      deletedAt: null,
      OR: [
        { lifecycle: { in: ["PENDING_APPROVAL", "ACTIVE"] } },
        { id: targetId },
      ],
    },
    select: { dailyBudget: true },
  });
  const committed = rows.reduce(
    (sum, r) => sum + (r.dailyBudget ? Number(r.dailyBudget) * days : 0),
    0,
  );
  if (committed > limit) {
    throw new BadRequestError(
      `Orçamento estourado: o comprometido do mês (${brl(committed)}) ultrapassa ` +
        `o teto do cliente (${brl(limit)}). Ajuste a verba diária ou o teto na ficha.`,
    );
  }
}

async function loadManaged(id: string) {
  const space = await getActiveSpaceId();
  const c = await prisma.adCampaign.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!c) throw new NotFoundError("Campanha não encontrada");
  return { space, c };
}

export interface LifecycleResult {
  triggered: number;
  campaign: AdCampaignDTO | null;
}

/**
 * Envia a campanha para o N8N criar (SEMPRE pausada). DRAFT/null → PENDING_APPROVAL.
 * Valida o orçamento antes. `triggered = 0` significa que não há automação
 * `campaign-create` configurada no N8N ainda.
 */
export async function submitCampaign(id: string): Promise<LifecycleResult> {
  const { space, c } = await loadManaged(id);
  if (c.lifecycle && c.lifecycle !== "DRAFT") {
    throw new BadRequestError("A campanha já foi enviada para automação.");
  }
  await assertBudgetOk(c.clientId, c.periodYear, c.periodMonth, c.id);

  await prisma.adCampaign.update({
    where: { id },
    data: { lifecycle: "PENDING_APPROVAL", lifecycleError: null },
  });

  const triggered = await triggerAutomationsByType(
    space,
    CAMPAIGN_CREATE_AUTOMATION_TYPE,
    {
      clientId: c.clientId,
      campaignId: c.id,
      platform: c.platform,
      name: c.name,
      objective: c.objective,
      campaignType: c.campaignType,
      dailyBudget: c.dailyBudget ? Number(c.dailyBudget) : null,
    },
  );
  return { triggered, campaign: await getCampaign(id) };
}

/**
 * Aprova e ativa a campanha (PENDING_APPROVAL → ACTIVE) — ativação manual.
 * Também reativa uma campanha PAUSED (PAUSED → ACTIVE).
 */
export async function approveCampaign(
  id: string,
  userId?: string,
): Promise<LifecycleResult> {
  const { space, c } = await loadManaged(id);
  if (c.lifecycle !== "PENDING_APPROVAL" && c.lifecycle !== "PAUSED") {
    throw new BadRequestError(
      "Só é possível ativar campanhas aguardando aprovação ou pausadas.",
    );
  }
  await assertBudgetOk(c.clientId, c.periodYear, c.periodMonth, c.id);

  await prisma.adCampaign.update({
    where: { id },
    data: {
      lifecycle: "ACTIVE",
      approvedAt: new Date(),
      approvedById: userId ?? null,
      lifecycleError: null,
    },
  });

  const triggered = await triggerAutomationsByType(
    space,
    CAMPAIGN_ACTIVATE_AUTOMATION_TYPE,
    { clientId: c.clientId, campaignId: c.id, externalId: c.externalId },
  );
  return { triggered, campaign: await getCampaign(id) };
}

/** Pausa a campanha ativa (ACTIVE → PAUSED). */
export async function pauseCampaign(id: string): Promise<LifecycleResult> {
  const { space, c } = await loadManaged(id);
  if (c.lifecycle !== "ACTIVE") {
    throw new BadRequestError("Só é possível pausar campanhas ativas.");
  }
  await prisma.adCampaign.update({
    where: { id },
    data: { lifecycle: "PAUSED" },
  });

  const triggered = await triggerAutomationsByType(
    space,
    CAMPAIGN_PAUSE_AUTOMATION_TYPE,
    { clientId: c.clientId, campaignId: c.id, externalId: c.externalId },
  );
  return { triggered, campaign: await getCampaign(id) };
}
