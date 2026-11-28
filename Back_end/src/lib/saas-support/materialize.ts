/**
 * Transforma os pedidos do cliente SaaS em Tickets da fila da LeadForge —
 * Feature-019.8. Lado da AGÊNCIA: roda no agendador (`saas-suporte-materializar`)
 * e nunca é alcançado por rota de tenant (a trava de arquitetura garante).
 *
 * Os Tickets seguem single-tenant (dono `leadforge`, espaço `marketing`): o
 * ticket nasce na fila que a equipe já usa, com a organização e o plano no
 * assunto e na descrição. O cliente não ganha acesso a Tickets.
 *
 * Garantias:
 *  - um pedido vira no máximo um ticket (lock por pedido + leitura sob lock);
 *  - falha de um pedido nunca derruba os outros nem o agendador: conta a
 *    tentativa e guarda só um CÓDIGO curto (nunca texto do cliente);
 *  - depois de 5 tentativas o pedido fica "parado" e aparece para a equipe;
 *  - efeitos secundários (e-mail e sino da equipe) nunca desfazem o ticket.
 */

import { prisma } from "@backend/lib/prisma";
import { createTicket, logTicketEvent } from "@backend/lib/tickets/repository";
import { runTicketOpenedSideEffects } from "@backend/lib/tickets/on-opened";
import { publicTicketSchema } from "@backend/lib/tickets/validation";
import { loadFlowSegment } from "@backend/lib/saas-quota/account";
import { loadPackageLabels } from "@backend/lib/saas-catalog/package-labels";

import {
  MAX_ATTEMPTS,
  SUPPORT_CATEGORY_LABEL,
  SUPPORT_TICKET_TYPE,
  type SupportCategory,
} from "./types";

/** Espaço da agência onde os chamados do SaaS caem. */
export const SUPPORT_TICKET_SPACE = "marketing";
const BATCH = 20;
const SUBJECT_MAX = 140;

export interface MaterializeResult {
  processed: number;
  created: number;
  failed: number;
}

type Outcome = "created" | "skipped" | "failed";

function ticketSubject(
  category: SupportCategory,
  orgName: string,
  subject: string,
): string {
  // Feature-063: o pedido do monitoramento vem do LegisPro, não do Flow.
  const product = category === "LEGAL_MONITORING" ? "LegisPro" : "Flow";
  const text = `[${product} · ${SUPPORT_CATEGORY_LABEL[category]}] ${orgName} — ${subject}`;
  return text.length <= SUBJECT_MAX
    ? text
    : `${text.slice(0, SUBJECT_MAX - 1)}…`;
}

async function planLabelOf(tenantId: string | null): Promise<string | null> {
  if (!tenantId) return null;
  try {
    const segment = await loadFlowSegment(tenantId);
    return segment
      ? (await loadPackageLabels(prisma))[segment.packageCode]
      : null;
  } catch {
    return null; // o plano é só contexto; nunca impede o ticket
  }
}

/** Código curto da falha: nunca a mensagem, que pode ter dado do cliente. */
function errorCode(error: unknown): string {
  const name = error instanceof Error ? error.name : "Error";
  return name.slice(0, 60);
}

async function materializeOne(requestId: string): Promise<Outcome> {
  let ticketId: string | null = null;
  let ticketCode = "";

  try {
    const outcome = await prisma.$transaction(
      async (tx): Promise<Outcome> => {
        const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(hashtext(${`saas-support:${requestId}`})::bigint) AS locked`;
        if (!locked) return "skipped"; // outro processo está nele

        const request = await tx.saasSupportRequest.findUnique({
          where: { id: requestId },
          select: {
            id: true,
            category: true,
            subject: true,
            description: true,
            ticketId: true,
            organization: { select: { name: true, tenantId: true } },
            requester: { select: { name: true, email: true } },
          },
        });
        if (!request || request.ticketId) return "skipped";
        if (!request.requester) {
          // Quem abriu foi removido: não há como responder. Para de tentar.
          await tx.saasSupportRequest.update({
            where: { id: requestId },
            data: { attempts: MAX_ATTEMPTS, lastError: "no_requester" },
          });
          return "failed";
        }

        const plan = await planLabelOf(request.organization.tenantId);
        const input = publicTicketSchema.parse({
          space: SUPPORT_TICKET_SPACE,
          type: SUPPORT_TICKET_TYPE[request.category],
          subject: ticketSubject(
            request.category,
            request.organization.name,
            request.subject,
          ),
          description: [
            request.description,
            "",
            "— Pedido aberto pelo cliente no LeadForge Flow.",
            `Organização: ${request.organization.name}`,
            ...(plan ? [`Plano: ${plan}`] : []),
          ].join("\n"),
          requesterName: request.requester.name,
          requesterEmail: request.requester.email,
          priority: "MEDIUM",
          consent: true,
        });

        const { ticket } = await createTicket(input, {
          source: "flow",
          skipRegisteredClient: true,
        });
        await tx.saasSupportRequest.update({
          where: { id: requestId },
          data: {
            ticketId: ticket.id,
            materializedAt: new Date(),
            lastError: null,
          },
        });
        ticketId = ticket.id;
        ticketCode = ticket.code;
        return "created";
      },
      { timeout: 30_000, maxWait: 5_000 },
    );

    if (outcome === "created" && ticketId) {
      // Depois do commit: aviso à equipe e trilha nunca desfazem o ticket.
      try {
        await runTicketOpenedSideEffects(ticketId);
      } catch {
        // O orquestrador registra o que falhou; o ticket já existe.
      }
      try {
        await logTicketEvent({
          space: SUPPORT_TICKET_SPACE,
          ticketId,
          type: "ticket.created",
          message: `Chamado ${ticketCode} aberto por um cliente do LeadForge Flow.`,
          metadata: { code: ticketCode, source: "flow" },
        });
      } catch {
        // Trilha é secundária.
      }
    }
    return outcome;
  } catch (error) {
    await prisma.saasSupportRequest.updateMany({
      where: { id: requestId, ticketId: null },
      data: { attempts: { increment: 1 }, lastError: errorCode(error) },
    });
    return "failed";
  }
}

/** Processa o lote de pedidos ainda sem ticket. Idempotente e seguro de repetir. */
export async function materializeSupportRequests(): Promise<MaterializeResult> {
  const pending = await prisma.saasSupportRequest.findMany({
    where: {
      ticketId: null,
      materializedAt: null,
      attempts: { lt: MAX_ATTEMPTS },
    },
    orderBy: { createdAt: "asc" },
    take: BATCH,
    select: { id: true },
  });
  const result: MaterializeResult = { processed: 0, created: 0, failed: 0 };
  for (const { id } of pending) {
    const outcome = await materializeOne(id);
    result.processed += 1;
    if (outcome === "created") result.created += 1;
    if (outcome === "failed") result.failed += 1;
  }
  return result;
}
