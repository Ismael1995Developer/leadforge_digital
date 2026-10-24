/**
 * Repositório dos fluxos automáticos do WhatsApp (por espaço) — CRUD gerenciado
 * em Configurações (admin) + o motor de execução (iniciar/avançar instâncias)
 * usado pela rota de webhook (mensagem nova) e pelo cron (avançar espera).
 *
 * v1: fluxo linear, sem ramificação — um fluxo ativo por espaço; cada
 * conversa ganha no máximo uma WaFlowInstance por fluxo (nunca reinicia).
 */

import { prisma } from "@backend/lib/prisma";
import type { WaFlow, WaFlowStep } from "@prisma/client";
import { NotFoundError } from "@backend/lib/api";
import { isGroupJid } from "../ui";
import type { WaFlowDTO } from "./types";
import type { CreateFlowInput, UpdateFlowInput } from "./validation";

const TENANT_ID = "leadforge";

type FlowWithSteps = WaFlow & { steps: WaFlowStep[] };

function toDTO(flow: FlowWithSteps): WaFlowDTO {
  return {
    id: flow.id,
    space: flow.space,
    name: flow.name,
    active: flow.active,
    steps: [...flow.steps]
      .sort((a, b) => a.order - b.order)
      .map((s) => ({
        id: s.id,
        order: s.order,
        text: s.text,
        waitMinutes: s.waitMinutes,
      })),
    createdAt: flow.createdAt.toISOString(),
    updatedAt: flow.updatedAt.toISOString(),
  };
}

/** Só um fluxo ativo por espaço — desliga os outros ao ativar um novo. */
async function deactivateOthers(
  space: string,
  exceptId?: string,
): Promise<void> {
  await prisma.waFlow.updateMany({
    where: {
      tenantId: TENANT_ID,
      space,
      active: true,
      ...(exceptId ? { NOT: { id: exceptId } } : {}),
    },
    data: { active: false },
  });
}

export async function listFlows(space: string): Promise<WaFlowDTO[]> {
  const rows = await prisma.waFlow.findMany({
    where: { tenantId: TENANT_ID, space },
    include: { steps: { orderBy: { order: "asc" } } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(toDTO);
}

export async function getFlow(id: string): Promise<WaFlowDTO | null> {
  const flow = await prisma.waFlow.findFirst({
    where: { id, tenantId: TENANT_ID },
    include: { steps: { orderBy: { order: "asc" } } },
  });
  return flow ? toDTO(flow) : null;
}

export async function createFlow(input: CreateFlowInput): Promise<WaFlowDTO> {
  if (input.active) await deactivateOthers(input.space);
  const created = await prisma.waFlow.create({
    data: {
      tenantId: TENANT_ID,
      space: input.space,
      name: input.name,
      active: input.active,
      steps: {
        create: input.steps.map((s, i) => ({
          order: i,
          text: s.text,
          waitMinutes: s.waitMinutes,
        })),
      },
    },
    include: { steps: { orderBy: { order: "asc" } } },
  });
  return toDTO(created);
}

export async function updateFlow(
  id: string,
  input: UpdateFlowInput,
): Promise<WaFlowDTO> {
  const existing = await prisma.waFlow.findFirst({
    where: { id, tenantId: TENANT_ID },
  });
  if (!existing) throw new NotFoundError("Fluxo não encontrado.");

  if (input.active) await deactivateOthers(existing.space, id);

  const data: {
    name?: string;
    active?: boolean;
    steps?: { create: { order: number; text: string; waitMinutes: number }[] };
  } = {
    name: input.name ?? undefined,
    active: input.active ?? undefined,
  };
  if (input.steps) {
    data.steps = {
      create: input.steps.map((s, i) => ({
        order: i,
        text: s.text,
        waitMinutes: s.waitMinutes,
      })),
    };
  }

  const updateOp = prisma.waFlow.update({
    where: { id },
    data,
    include: { steps: { orderBy: { order: "asc" } } },
  });

  // Sem mexer nos passos: update direto. Com passos novos: apaga os antigos
  // e recria numa transação (a lista inteira é salva de uma vez pelo editor
  // desta fase — mais simples que fazer diff item a item).
  if (!input.steps) return toDTO(await updateOp);
  const [, updated] = await prisma.$transaction([
    prisma.waFlowStep.deleteMany({ where: { flowId: id } }),
    updateOp,
  ]);
  return toDTO(updated);
}

export async function deleteFlow(id: string): Promise<void> {
  const existing = await prisma.waFlow.findFirst({
    where: { id, tenantId: TENANT_ID },
  });
  if (!existing) throw new NotFoundError("Fluxo não encontrado.");
  await prisma.waFlow.delete({ where: { id } }); // cascade apaga steps + instâncias
}

// ---------------------------------------------------------------------------
// Motor de execução — usado pela rota de webhook e pelo cron, não pela UI.
// ---------------------------------------------------------------------------

/** Espera até a nova tentativa de um passo cujo envio falhou. */
const FLOW_RETRY_DELAY_MS = 15 * 60_000;

/** O que precisa ser enviado de fato (quem chama fala com o gateway do WhatsApp). */
export interface FlowSendJob {
  /** Espaço/conta do WhatsApp (mesmo id usado no gateway). */
  account: string;
  /** JID da conversa. */
  jid: string;
  text: string;
  /** Id do WaFlow — marca a mensagem como `senderType: "flow"` na origem. */
  flowId: string;
  /** Instância e índice do passo deste envio — `rescheduleFailedFlowStep`
   *  usa os dois para devolver o passo se o envio falhar. */
  instanceId: string;
  stepIndex: number;
}

/**
 * Chamado quando chega a primeira mensagem de uma conversa. Se houver um
 * fluxo ativo no espaço e a conversa ainda não tem instância dele, cria a
 * instância e devolve o primeiro passo pra enviar. `null` = nada a fazer
 * (sem fluxo ativo, ou a conversa já passou por este fluxo antes).
 */
export async function startInstanceIfNeeded(
  space: string,
  chatId: string,
): Promise<FlowSendJob | null> {
  // Fluxo é conversa com UMA pessoa — num grupo, falaria com todo mundo.
  if (isGroupJid(chatId)) return null;
  const flow = await prisma.waFlow.findFirst({
    where: { tenantId: TENANT_ID, space, active: true },
    include: { steps: { orderBy: { order: "asc" } } },
  });
  if (!flow || flow.steps.length === 0) return null;

  const existing = await prisma.waFlowInstance.findUnique({
    where: { flowId_chatId: { flowId: flow.id, chatId } },
  });
  if (existing) return null;

  const first = flow.steps[0]!;
  const hasNext = flow.steps.length > 1;
  const instance = await prisma.waFlowInstance.create({
    data: {
      flowId: flow.id,
      space,
      chatId,
      stepIndex: 0,
      status: hasNext ? "running" : "completed",
      nextSendAt: hasNext
        ? new Date(Date.now() + first.waitMinutes * 60_000)
        : null,
    },
  });
  return {
    account: space,
    jid: chatId,
    text: first.text,
    flowId: flow.id,
    instanceId: instance.id,
    stepIndex: 0,
  };
}

/**
 * Avança toda instância cujo `nextSendAt` já venceu — devolve a lista de
 * mensagens que precisam ser enviadas (uma por instância avançada). Chamado
 * periodicamente pelo cron.
 */
export async function advanceDueInstances(): Promise<FlowSendJob[]> {
  const due = await prisma.waFlowInstance.findMany({
    where: { status: "running", nextSendAt: { lte: new Date() } },
    include: { flow: { include: { steps: { orderBy: { order: "asc" } } } } },
  });

  const jobs: FlowSendJob[] = [];
  for (const instance of due) {
    const steps = instance.flow.steps;
    const nextIndex = instance.stepIndex + 1;
    const nextStep = steps[nextIndex];
    if (!nextStep) {
      // Defensivo: não deveria acontecer (nextSendAt só é setado quando há
      // próximo passo), mas fecha a instância pra não tentar pra sempre.
      await prisma.waFlowInstance.update({
        where: { id: instance.id },
        data: { status: "completed", nextSendAt: null },
      });
      continue;
    }
    const hasMore = Boolean(steps[nextIndex + 1]);
    // Reivindica o passo de forma condicional: duas execuções do cron que se
    // sobreponham leem a mesma instância vencida, mas só uma avança — a
    // outra não envia o mesmo passo de novo.
    const claimed = await prisma.waFlowInstance.updateMany({
      where: {
        id: instance.id,
        stepIndex: instance.stepIndex,
        status: "running",
      },
      data: {
        stepIndex: nextIndex,
        status: hasMore ? "running" : "completed",
        nextSendAt: hasMore
          ? new Date(Date.now() + nextStep.waitMinutes * 60_000)
          : null,
      },
    });
    if (claimed.count === 0) continue;
    jobs.push({
      account: instance.space,
      jid: instance.chatId,
      text: nextStep.text,
      flowId: instance.flowId,
      instanceId: instance.id,
      stepIndex: nextIndex,
    });
  }
  return jobs;
}

/**
 * O envio do passo falhou (conta desconectada, gateway fora…): devolve a
 * instância para antes dele e agenda nova tentativa pelo cron. Sem isto o
 * passo já estava marcado como enviado e se perdia. Falha no 1º passo deixa
 * `stepIndex = -1` (nenhum enviado) — o cron manda o passo 0 na retomada.
 * Condicional: só volta atrás se a instância ainda está neste passo.
 */
export async function rescheduleFailedFlowStep(
  job: FlowSendJob,
  now: Date = new Date(),
): Promise<void> {
  await prisma.waFlowInstance.updateMany({
    where: { id: job.instanceId, stepIndex: job.stepIndex },
    data: {
      stepIndex: job.stepIndex - 1,
      status: "running",
      nextSendAt: new Date(now.getTime() + FLOW_RETRY_DELAY_MS),
    },
  });
}

/**
 * O envio foi recusado porque a conta está com o envio PAUSADO: encerra a
 * instância (`cancelled`) em vez de reagendar. Reagendar faria o passo sair
 * sozinho quando a pausa acabasse — mensagem atrasada, fora de contexto. O
 * cron só avança `running`, e a instância continua existindo, então a
 * conversa também não recomeça o fluxo. Condicional como o reagendamento:
 * só age se a instância ainda está neste passo.
 */
export async function cancelFlowInstanceOnPausedSend(
  job: FlowSendJob,
): Promise<void> {
  await prisma.waFlowInstance.updateMany({
    where: { id: job.instanceId, stepIndex: job.stepIndex },
    data: { status: "cancelled", nextSendAt: null },
  });
}
