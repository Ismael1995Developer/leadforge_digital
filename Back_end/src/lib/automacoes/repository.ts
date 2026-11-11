/**
 * Repositório do módulo Automações — CRUD + registro de execuções (AutomationRun)
 * + enriquecimento com o status real do N8N. Escopado pelo espaço ativo.
 */

import { prisma } from "@backend/lib/prisma";
import { activeTenantScope } from "@backend/lib/tenant/scope-store";
import type { Automation, Prisma } from "@prisma/client";
import {
  NotFoundError,
  ForbiddenError,
  BadRequestError,
} from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import type { SpaceId } from "@backend/lib/spaces/config";
import {
  n8nHealth,
  latestExecutionByWorkflow,
  triggerWebhook,
} from "@backend/lib/n8n/client";
import type {
  AutomationDTO,
  AutomationListResult,
  AutomationListFilters,
  AutomationRunDTO,
} from "./types";
import type {
  AutomationCreateInput,
  AutomationUpdateInput,
} from "./validation";

const TENANT_ID = "leadforge";

function baseDTO(a: Automation): Omit<AutomationDTO, "lastRun" | "n8nStatus"> {
  return {
    ...a,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
    deletedAt: a.deletedAt ? a.deletedAt.toISOString() : null,
  };
}

export async function listAutomations(
  filters: AutomationListFilters = {},
): Promise<AutomationListResult> {
  const space = await getActiveSpaceId();
  const where: Prisma.AutomationWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.active !== undefined) where.active = filters.active;
  if (filters.q) {
    const q = filters.q.trim();
    where.OR = [
      { name: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
    ];
  }

  const rows = await prisma.automation.findMany({
    where,
    orderBy: { createdAt: "desc" },
  });

  const ids = rows.map((r) => r.id);
  const runs = ids.length
    ? await prisma.automationRun.findMany({
        where: { automationId: { in: ids } },
        orderBy: { runAt: "desc" },
        select: { automationId: true, status: true, runAt: true },
      })
    : [];
  const lastRunByAutomation: Record<string, { status: string; runAt: string }> =
    {};
  for (const r of runs) {
    if (!lastRunByAutomation[r.automationId]) {
      lastRunByAutomation[r.automationId] = {
        status: r.status,
        runAt: r.runAt.toISOString(),
      };
    }
  }

  const [health, execByWorkflow] = await Promise.all([
    n8nHealth(),
    latestExecutionByWorkflow(),
  ]);

  const automations: AutomationDTO[] = rows.map((a) => ({
    ...baseDTO(a),
    lastRun: lastRunByAutomation[a.id] ?? null,
    n8nStatus: a.n8nWorkflowId
      ? (execByWorkflow[a.n8nWorkflowId]?.status ?? null)
      : null,
  }));

  return { automations, n8n: health };
}

export async function getAutomation(id: string): Promise<AutomationDTO | null> {
  const space = await getActiveSpaceId();
  const a = await prisma.automation.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!a) return null;
  return { ...baseDTO(a), lastRun: null, n8nStatus: null };
}

/** Webhook obrigatório quando o modo de disparo não é AGENDADO (a rotina automática não chama nada nesse caso). */
function assertModeHasWebhookWhenRequired(
  mode: Automation["mode"] | undefined,
  webhookUrl: string | null | undefined,
): void {
  if (mode && mode !== "AGENDADO" && !webhookUrl) {
    throw new BadRequestError(
      "Webhook obrigatório quando o modo é Webhook ou Híbrido.",
    );
  }
}

export async function createAutomation(
  input: AutomationCreateInput,
  userId?: string,
  userRole?: string | null,
): Promise<AutomationDTO> {
  // Campo sensível: só admin cadastra/altera o webhook do n8n (o resto do
  // formulário continua editável por qualquer colaborador autenticado).
  if (input.webhookUrl && userRole !== "admin") {
    throw new ForbiddenError(
      "Só administradores podem cadastrar o webhook do n8n.",
    );
  }
  assertModeHasWebhookWhenRequired(input.mode, input.webhookUrl);

  const space = await getActiveSpaceId();
  const a = await prisma.automation.create({
    data: {
      ...input,
      tenantId: TENANT_ID,
      space,
      createdById: userId ?? null,
    },
  });
  return { ...baseDTO(a), lastRun: null, n8nStatus: null };
}

export async function updateAutomation(
  id: string,
  input: AutomationUpdateInput,
  userRole?: string | null,
): Promise<AutomationDTO> {
  const space = await getActiveSpaceId();
  const existing = await prisma.automation.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!existing) throw new NotFoundError("Automação não encontrada");

  if (
    input.webhookUrl !== undefined &&
    input.webhookUrl !== (existing.webhookUrl ?? undefined) &&
    userRole !== "admin"
  ) {
    throw new ForbiddenError(
      "Só administradores podem alterar o webhook do n8n.",
    );
  }
  const mergedMode = input.mode ?? existing.mode;
  const mergedWebhookUrl =
    input.webhookUrl !== undefined ? input.webhookUrl : existing.webhookUrl;
  assertModeHasWebhookWhenRequired(mergedMode, mergedWebhookUrl);

  const a = await prisma.automation.update({ where: { id }, data: input });
  return { ...baseDTO(a), lastRun: null, n8nStatus: null };
}

export async function softDeleteAutomation(id: string): Promise<void> {
  const existing = await getAutomation(id);
  if (!existing) throw new NotFoundError("Automação não encontrada");
  await prisma.automation.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

/**
 * O callback do n8n (sem sessão) só pode registrar execução de automação que
 * EXISTE e que é da agência: automação cujo tenant é de uma organização SaaS
 * nunca é aceita (Feature-017.5, achado 6 da 11.1). Mesma resposta para
 * "não existe" e "é de SaaS": o callback não vira oráculo de ids.
 */
export async function isCallbackAutomation(
  automationId: string,
): Promise<boolean> {
  const automation = await prisma.automation.findFirst({
    where: { id: automationId, deletedAt: null },
    select: { tenantId: true },
  });
  if (!automation) return false;
  const saas = await prisma.saasOrganization.count({
    where: { tenantId: automation.tenantId },
  });
  return saas === 0;
}

/** Registra uma execução no histórico. */
export async function recordRun(
  automationId: string,
  status: string,
  source: string,
  payload?: unknown,
  error?: string,
): Promise<void> {
  await prisma.automationRun.create({
    data: {
      automationId,
      status,
      source,
      error: error ?? null,
      payload: (payload as Prisma.InputJsonValue) ?? undefined,
    },
  });
}

export async function listRuns(
  automationId: string,
  limit = 20,
): Promise<AutomationRunDTO[]> {
  const space = await getActiveSpaceId();
  const automation = await prisma.automation.findFirst({
    where: { id: automationId, tenantId: TENANT_ID, space, deletedAt: null },
    select: { id: true },
  });
  if (!automation) throw new NotFoundError("Automação não encontrada");

  const runs = await prisma.automationRun.findMany({
    where: { automationId },
    orderBy: { runAt: "desc" },
    take: limit,
  });
  return runs.map((r) => ({
    id: r.id,
    automationId: r.automationId,
    status: r.status,
    source: r.source,
    error: r.error,
    runAt: r.runAt.toISOString(),
  }));
}

/** Dispara a automação pelo webhook do N8N e registra o resultado. */
export async function triggerAutomation(
  id: string,
): Promise<{ ok: boolean; status: number }> {
  const automation = await getAutomation(id);
  if (!automation) throw new NotFoundError("Automação não encontrada");
  if (!automation.webhookUrl) {
    await recordRun(id, "error", "os", undefined, "Sem webhook configurado");
    return { ok: false, status: 0 };
  }

  const result = await triggerWebhook(automation.webhookUrl, {
    automationId: id,
    triggeredBy: "leadforge-os",
    at: new Date().toISOString(),
  });

  await recordRun(
    id,
    result.ok ? "triggered" : "error",
    "os",
    { httpStatus: result.status },
    result.ok ? undefined : (result.error ?? `HTTP ${result.status}`),
  );

  return { ok: result.ok, status: result.status };
}

/**
 * Dispara sozinha toda automação ativa de uma categoria (`type`) num espaço —
 * ex.: `LEAD_NOVO_AUTOMATION_TYPE` quando `/api/public/leads` cria um lead.
 * Roda fora do contexto de sessão/cookie (rota pública), por isso recebe
 * `space` explícito em vez de `getActiveSpaceId()` (mesmo motivo do
 * `spaceOverride` em `generateRecurringInvoices`, financeiro/repository.ts).
 * Nunca lança: o gatilho de negócio (criar o lead) não pode falhar por causa
 * de automação/N8N fora do ar. Retorna quantas dispararam com sucesso.
 */
export async function triggerAutomationsByType(
  space: SpaceId,
  type: string,
  payload?: Record<string, unknown>,
): Promise<number> {
  // Feature-017.3 (B3): requisição de tenant SaaS nunca aciona as automações
  // (n8n) da agência — qualquer que seja o chamador. As automações são da
  // agência; dado de cliente SaaS não sai por elas.
  if (activeTenantScope()) return 0;
  try {
    const automations = await prisma.automation.findMany({
      where: {
        tenantId: TENANT_ID,
        space,
        type,
        active: true,
        deletedAt: null,
        webhookUrl: { not: null },
      },
    });

    let triggered = 0;
    for (const a of automations) {
      try {
        const result = await triggerWebhook(a.webhookUrl!, {
          automationId: a.id,
          type,
          at: new Date().toISOString(),
          ...payload,
        });
        await recordRun(
          a.id,
          result.ok ? "triggered" : "error",
          type,
          { httpStatus: result.status, ...payload },
          result.ok ? undefined : (result.error ?? `HTTP ${result.status}`),
        );
        if (result.ok) triggered++;
      } catch (err) {
        console.error(
          `[automacoes] Falha ao disparar automação ${a.id} (${type}):`,
          err,
        );
      }
    }
    return triggered;
  } catch (err) {
    console.error(
      `[automacoes] Falha ao buscar automações da categoria ${type}:`,
      err,
    );
    return 0;
  }
}
