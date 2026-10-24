/**
 * N8nDispatchService — dispara o webhook do n8n no modo manual/HIBRIDO
 * (nunca do navegador: só chamado por rotas de servidor). Módulo de funções,
 * não classe (mesmo padrão de lib/n8n/client.ts e lib/automacoes/repository.ts).
 * Nunca lança e nunca muda o status do job em caso de falha de rede/timeout —
 * o job continua AGENDADO/PROCESSANDO e será resolvido pelo próximo
 * claim-due ou por um novo "Publicar agora"; só registra a tentativa.
 */

import type {
  Automation,
  ContentPost,
  SocialPublicationJob,
} from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  isAllowedN8nWebhookUrl,
  resolveN8nWebhookAllowedDomain,
} from "./webhook-url";
import { signDispatchRequest } from "./hmac";
import { recordJobEvent } from "./events";

const DISPATCH_TIMEOUT_MS = 10_000; // mesma constante de lib/n8n/client.ts (triggerWebhook)
const SOCIAL_POSTING_AUTOMATION_TYPE = "social_posting";

interface DispatchOutcome {
  dispatched: boolean;
  status?: number;
  error?: string;
}

function nowTimestampSec(): string {
  return String(Math.floor(Date.now() / 1000));
}

/**
 * Import tardio de `recordRun` — `automacoes/repository.ts` importa
 * `getActiveSpaceId` (que exige `next/headers`/NextAuth) no topo do arquivo;
 * um import estático aqui quebraria qualquer chamador sem contexto de
 * requisição (ex.: testes). Mesmo idioma já usado em lib/tenant/context.ts.
 */
async function recordAutomationRun(
  automationId: string,
  status: string,
  source: string,
  payload?: unknown,
  error?: string,
): Promise<void> {
  const { recordRun } = await import("@backend/lib/automacoes/repository");
  await recordRun(automationId, status, source, payload, error);
}

async function findEligibleAutomations(
  tenantId: string,
  space: string,
): Promise<Automation[]> {
  return prisma.automation.findMany({
    where: {
      tenantId,
      space,
      type: SOCIAL_POSTING_AUTOMATION_TYPE,
      active: true,
      mode: { in: ["WEBHOOK", "HIBRIDO"] },
      deletedAt: null,
      webhookUrl: { not: null },
    },
  });
}

async function postSigned(
  url: string,
  payload: Record<string, unknown>,
  secret: string,
): Promise<{ ok: boolean; status: number; error?: string }> {
  const body = JSON.stringify(payload);
  const timestamp = nowTimestampSec();
  const signature = signDispatchRequest(body, timestamp, secret);

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-LeadForge-Key": secret,
        "X-LeadForge-Timestamp": timestamp,
        "X-LeadForge-Signature": signature,
      },
      body,
      signal: AbortSignal.timeout(DISPATCH_TIMEOUT_MS),
    });
    return { ok: res.ok, status: res.status };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      error:
        error instanceof DOMException && error.name === "TimeoutError"
          ? "Timeout ao chamar o webhook do n8n."
          : "Não foi possível alcançar o webhook do n8n.",
    };
  }
}

/** Dispara o disparo manual/HIBRIDO de publicação pra todas as automações elegíveis. */
export async function dispatchManualPublish(input: {
  job: SocialPublicationJob;
  post: ContentPost;
}): Promise<DispatchOutcome> {
  const { job } = input;
  const secret = process.env.LEADFORGE_N8N_DISPATCH_SECRET;
  if (!secret) {
    await recordJobEvent({
      jobId: job.id,
      type: "DISPATCH_ATTEMPT",
      errorMessage: "LEADFORGE_N8N_DISPATCH_SECRET não configurado.",
    });
    return {
      dispatched: false,
      error: "Disparo desligado: segredo não configurado.",
    };
  }

  const automations = await findEligibleAutomations(job.tenantId, job.space);
  if (automations.length === 0) {
    await recordJobEvent({
      jobId: job.id,
      type: "DISPATCH_ATTEMPT",
      errorMessage:
        "Nenhuma automação social_posting ativa (modo WEBHOOK/HIBRIDO).",
    });
    return { dispatched: false, error: "Nenhuma automação configurada." };
  }

  const allowedDomain = resolveN8nWebhookAllowedDomain();
  let dispatchedAny = false;
  let lastStatus: number | undefined;
  let lastError: string | undefined;

  for (const automation of automations) {
    // Defesa em profundidade — a URL já deveria ter sido validada no cadastro
    // (validation.ts), mas revalida aqui contra o domínio ATUAL configurado.
    if (!isAllowedN8nWebhookUrl(automation.webhookUrl!, allowedDomain)) {
      await recordJobEvent({
        jobId: job.id,
        type: "DISPATCH_ATTEMPT",
        automationId: automation.id,
        errorMessage: "Webhook fora do domínio permitido — disparo bloqueado.",
      });
      await recordAutomationRun(
        automation.id,
        "error",
        "social-publishing",
        { jobId: job.id },
        "Webhook fora do domínio permitido.",
      );
      continue;
    }

    const payload = {
      event: "social_publication.publish_requested",
      automationId: automation.id,
      publicationId: job.postId,
      jobId: job.id,
      tenantId: job.tenantId,
      idempotencyKey: job.idempotencyKey,
      requestedAt: new Date().toISOString(),
      mode: automation.mode,
      channel: job.channel,
    };

    const result = await postSigned(automation.webhookUrl!, payload, secret);
    lastStatus = result.status;
    lastError = result.error;

    await recordJobEvent({
      jobId: job.id,
      type: "DISPATCH_ATTEMPT",
      automationId: automation.id,
      httpStatus: result.status || null,
      errorMessage: result.ok
        ? null
        : (result.error ?? `HTTP ${result.status}`),
      requestedById: job.requestedById,
    });
    await recordAutomationRun(
      automation.id,
      result.ok ? "triggered" : "error",
      "social-publishing",
      { jobId: job.id, httpStatus: result.status, mode: automation.mode },
      result.ok ? undefined : (result.error ?? `HTTP ${result.status}`),
    );

    if (result.ok) dispatchedAny = true;
  }

  return { dispatched: dispatchedAny, status: lastStatus, error: lastError };
}

/** Botão "Testar conexão" — evento de teste, nunca cria/mexe em job. Aceita só o subconjunto de campos necessário (DTO ou row do Prisma, tanto faz). */
export async function dispatchTestEvent(automation: {
  id: string;
  tenantId: string;
  webhookUrl: string | null;
  mode: Automation["mode"];
}): Promise<{
  ok: boolean;
  status?: number;
  durationMs: number;
  message: string;
}> {
  const secret = process.env.LEADFORGE_N8N_DISPATCH_SECRET;
  if (!secret) {
    return {
      ok: false,
      durationMs: 0,
      message: "LEADFORGE_N8N_DISPATCH_SECRET não configurado.",
    };
  }
  if (!automation.webhookUrl) {
    return {
      ok: false,
      durationMs: 0,
      message: "Automação sem webhook configurado.",
    };
  }
  const allowedDomain = resolveN8nWebhookAllowedDomain();
  if (!isAllowedN8nWebhookUrl(automation.webhookUrl, allowedDomain)) {
    return {
      ok: false,
      durationMs: 0,
      message: "Webhook fora do domínio permitido.",
    };
  }

  const payload = {
    event: "connection.test",
    automationId: automation.id,
    tenantId: automation.tenantId,
    requestedAt: new Date().toISOString(),
    mode: automation.mode,
  };

  const startedAt = Date.now();
  const result = await postSigned(automation.webhookUrl, payload, secret);
  const durationMs = Date.now() - startedAt;

  await recordAutomationRun(
    automation.id,
    result.ok ? "triggered" : "error",
    "test",
    { httpStatus: result.status, durationMs },
    result.ok ? undefined : (result.error ?? `HTTP ${result.status}`),
  );

  return {
    ok: result.ok,
    status: result.status || undefined,
    durationMs,
    message: result.ok
      ? `Conexão testada com sucesso (HTTP ${result.status}, ${durationMs}ms).`
      : (result.error ?? `O n8n respondeu com HTTP ${result.status}.`),
  };
}
