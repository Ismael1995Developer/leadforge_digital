/**
 * POST /api/chamados/aprovacao — decisão do solicitante sobre um chamado que
 * ficou acima do limite de exposição.
 *
 * PÚBLICO de propósito: o token do e-mail É a credencial. Não há sessão
 * porque o solicitante não tem conta no painel.
 *
 * É POST, e não um GET no próprio link do e-mail, por um motivo concreto:
 * antivírus e scanners de link fazem prefetch de URLs em mensagens. Um GET
 * que aprovasse a cobrança seria disparado por um robô de segurança antes de
 * a pessoa sequer abrir o e-mail. O link abre uma PÁGINA; a decisão exige um
 * clique deliberado que vira este POST.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { clientDecisionSchema } from "@/lib/tickets/validation";
import { prisma } from "@/lib/prisma";
import { applyClientDecision, logTicketEvent } from "@/lib/tickets/repository";
import {
  isImmediateQueueEntry,
  queueEntryTrailEvent,
} from "@/lib/tickets/queue-entry";
import { deliverQueueEnteredEmail } from "@/lib/tickets/queue-email";
import { getTicketForm } from "@/lib/tickets/form-config";
import { decisionSubject, renderDecisionEmail } from "@/lib/tickets/email";
import { sendEmail } from "@/lib/email";
import { resolveEmailDispatch } from "@/lib/email/resolve-dispatch";
import type { EmailEventKey } from "@/lib/email/events";
import { notifyTicketTeamSafe } from "@/lib/tickets/notifications";
import { brandedConfig } from "@/lib/tickets/opening-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function decisionEventKey(
  decision: "APPROVED" | "REJECTED" | "DEFERRED",
): EmailEventKey {
  if (decision === "APPROVED") return "ticket.decision_approved";
  if (decision === "REJECTED") return "ticket.decision_rejected";
  return "ticket.decision_deferred";
}

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

export async function POST(req: NextRequest) {
  try {
    const ip = clientIp(req);
    // Rate limit por IP: o token é forte (32 bytes), mas isto encarece
    // qualquer tentativa de varredura de links de aprovação.
    const limit = rateLimit(`chamado-aprovacao:${ip}`, 10, 60_000);
    if (!limit.ok) {
      return NextResponse.json(
        { error: "Muitas tentativas. Aguarde um momento." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        },
      );
    }

    const body = await req.json().catch(() => ({}));
    const parsed = clientDecisionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Link inválido." }, { status: 400 });
    }

    const result = await applyClientDecision({
      token: parsed.data.token,
      decision: parsed.data.decision,
      reason: parsed.data.reason ?? null,
      deferredUntil: parsed.data.deferredUntil ?? null,
      ip,
      userAgent: req.headers.get("user-agent"),
    });

    if (result.outcome !== "APPLIED") {
      // Nunca distingue "não existe" de "expirado" no STATUS http — as três
      // situações devolvem 409 com a mensagem própria, para o link não virar
      // um oráculo que confirma quais tokens existem.
      const message =
        result.outcome === "ALREADY_USED"
          ? "Esta solicitação já foi respondida."
          : result.outcome === "EXPIRED"
            ? "Este link expirou. Fale com a equipe para receber um novo."
            : result.outcome === "SUPERSEDED"
              ? "Esta solicitação de aprovação não está mais ativa."
              : "Link inválido ou já respondido.";
      return NextResponse.json({ error: message }, { status: 409 });
    }

    const ticket = result.ticket;
    const evento =
      result.decision === "APPROVED"
        ? ("ticket.client_approved" as const)
        : result.decision === "REJECTED"
          ? ("ticket.client_rejected" as const)
          : ("ticket.client_deferred" as const);
    const verbo =
      result.decision === "APPROVED"
        ? "aprovou"
        : result.decision === "REJECTED"
          ? "recusou"
          : "adiou";
    await logTicketEvent({
      space: ticket.space,
      ticketId: ticket.id,
      type: evento,
      message: `Aprovador ${verbo} a execução do chamado ${ticket.code}.`,
      metadata: {
        code: ticket.code,
        decision: result.decision,
        // O MOTIVO fica na trilha: é o que explica a decisão depois, e sem
        // ele uma recusa vira um "não" sem história. E-mail do aprovador
        // NÃO entra aqui — a trilha é lida por gente que não precisa dele.
        reason: result.reason,
        deferredUntil: result.deferredUntil?.toISOString() ?? null,
      },
    });

    // Entrada na fila (2C, etapa 4): aprovado entra agora, adiado entra na
    // data escolhida. Sem `userId` — quem decidiu é o aprovador externo,
    // que não tem conta no painel; o e-mail dele NÃO entra na trilha, pela
    // mesma razão dos eventos de decisão acima.
    const filaEvento = queueEntryTrailEvent(result.queueEntry, ticket);
    if (filaEvento) {
      await logTicketEvent({
        space: ticket.space,
        ticketId: ticket.id,
        ...filaEvento,
      });
    }

    // Aviso QUEUE_ENTERED ao solicitante (2C, etapa 7, D14) — só na entrada
    // IMEDIATA. Esta é a ÚNICA das três rotas que pode produzir uma entrada
    // FUTURA (adiamento, `DEFERRED`): nesse caso `isImmediateQueueEntry`
    // devolve falso e nada é enviado agora — o disparo, quando a data
    // chegar, é do cron (etapa 8), fora do escopo desta etapa. Best-effort,
    // rota PÚBLICA: uma falha de SMTP aqui nunca pode afetar a resposta ao
    // aprovador, que já decidiu.
    if (isImmediateQueueEntry(result.queueEntry, new Date())) {
      await deliverQueueEnteredEmail(ticket.id).catch(() => {});
    }

    // A equipe do espaço vê a decisão no sino. O motivo NÃO vai na
    // notificação — está na OS, onde o acesso é controlado — e o token
    // tampouco: esta função nem o recebe.
    await notifyTicketTeamSafe(ticket.id, {
      kind: "client_decision",
      decision: result.decision,
      occurredAt: new Date(ticket.clientDecisionAt ?? Date.now()),
      deferredUntil: result.deferredUntil,
    });

    // Quem abriu o chamado costuma ser outra pessoa, e sem este aviso ela só
    // descobriria a resposta pelo silêncio. Best-effort: a decisão já está
    // gravada, e uma falha de SMTP não pode desfazê-la nem virar erro para
    // quem acabou de decidir.
    const row = await prisma.ticket.findUnique({ where: { id: ticket.id } });
    const baseCfg = row ? getTicketForm(row.space) : null;
    const cfg =
      row && baseCfg
        ? await brandedConfig(row.space, baseCfg, row.projectPlanId)
        : null;
    if (row && cfg) {
      try {
        const eventKey = decisionEventKey(result.decision);
        const dispatch = await resolveEmailDispatch({
          eventKey,
          tenantId: row.tenantId,
          space: row.space,
          to: row.requesterEmail,
          clientId: row.clientId,
        });
        await sendEmail({
          to: row.requesterEmail,
          ...(dispatch.cc.length > 0 ? { cc: dispatch.cc } : {}),
          ...(dispatch.senderProfile
            ? { senderProfile: dispatch.senderProfile }
            : {}),
          subject: decisionSubject(row, cfg),
          html: renderDecisionEmail(row, cfg, {
            decision: result.decision,
            reason: result.reason,
            deferredUntil: result.deferredUntil,
          }),
        });
      } catch {
        // Decisão preservada; o aviso ao solicitante é secundário.
      }
    }

    return NextResponse.json({
      ok: true,
      decision: result.decision,
      code: ticket.code,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
