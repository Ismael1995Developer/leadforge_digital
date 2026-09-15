/**
 * POST /api/painel/tickets/:id/triagem — conclui a triagem do chamado.
 *
 * Congela valor/hora e estimativa, calcula a exposição aberta e decide se a
 * execução precisa do aval do solicitante. Só DEPOIS do commit envia o e-mail
 * — o único que o solicitante recebe em todo o fluxo.
 *
 * O e-mail é best-effort: uma falha de SMTP não pode desfazer uma triagem já
 * gravada. A consequência de falhar fica visível na resposta (`emailSent`),
 * para a tela poder avisar em vez de fingir que saiu.
 *
 * Admin apenas (GET e POST). Concluir a triagem decide prioridade,
 * estimativa, valor/hora congelado, faturabilidade, exposição e se o
 * solicitante precisa aprovar cobrança — o mesmo nível das configurações de
 * precificação e do faturável (`requireAdmin`). A prévia do GET expõe valor/
 * hora e exposição do espaço, então segue a mesma regra. O modelo do projeto
 * tem só admin × colaborador; não há permissão mais fina a reaproveitar.
 * Tenant e espaço continuam validados no repositório.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { sendEmail } from "@/lib/email";
import { prisma } from "@/lib/prisma";
import { triageTicketSchema } from "@/lib/tickets/validation";
import {
  triageTicket,
  logTicketEvent,
  openTicketExposureCents,
} from "@/lib/tickets/repository";
import { getPricingSettings } from "@/lib/precifica/repository";
import { resolveBillableRate } from "@/lib/jornada/finance/repository";
import { getTicketForm } from "@/lib/tickets/form-config";
import { renderTriageEmail, triageSubject } from "@/lib/tickets/email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — o que a tela de triagem precisa para mostrar a prévia ANTES de
 * concluir: presets do seletor, valor/hora vigente, exposição aberta e
 * limite. Números vindos do servidor, nunca recalculados no navegador: a
 * decisão final é sempre a do backend (ver `triageTicket`).
 *
 * `hourlyRateCents: null` = não configurado. A tela usa isso para avisar e
 * desabilitar a conclusão faturável, em vez de exibir R$ 0,00.
 */
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    await requireAdmin();
    const { id } = await ctx.params;
    const space = await getActiveSpaceId();
    const settings = await getPricingSettings(space);
    const resolved = await resolveBillableRate({ space, at: new Date() });
    const exposure = await openTicketExposureCents(prisma, space, id);

    return NextResponse.json({
      preview: {
        hourlyRateCents: resolved?.rate.billableCentsPerHour ?? null,
        currentExposureCents: exposure,
        limitCents: settings.ticketOpenExposureLimitCents,
        estimatePresetMinutes: settings.ticketEstimatePresetMinutes,
        triageSlaHours: settings.ticketTriageSlaHours,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    const me = await requireAdmin();
    const { id } = await ctx.params;
    const body = await req.json().catch(() => ({}));
    const parsed = triageTicketSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const result = await triageTicket(id, parsed.data, me.id);
    const space = await getActiveSpaceId();
    const ticket = result.ticket;

    await logTicketEvent({
      space,
      ticketId: ticket.id,
      type: "ticket.triaged",
      message: `Chamado ${ticket.code} triado (${ticket.billable ? "faturável" : "não faturável"}).`,
      userId: me.id,
      metadata: {
        code: ticket.code,
        estimatedMinutes: ticket.estimatedMinutes,
        estimatedAmountCents: ticket.estimatedAmountCents,
        hourlyRateCentsSnapshot: ticket.hourlyRateCentsSnapshot,
        requiresClientApproval: ticket.requiresClientApproval,
      },
    });
    if (result.approvalToken) {
      await logTicketEvent({
        space,
        ticketId: ticket.id,
        type: "ticket.approval_requested",
        message: `Chamado ${ticket.code} acima do limite — aprovação do solicitante solicitada.`,
        userId: me.id,
        metadata: {
          code: ticket.code,
          exposureAtTriageCents: ticket.exposureAtTriageCents,
          limitCents: ticket.exposureLimitCentsSnapshot,
        },
      });
    }

    // O e-mail precisa do registro COMPLETO (o DTO não carrega tudo que o
    // template usa) — relê depois do commit.
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id } });
    const cfg = getTicketForm(row.space);
    let emailSent = false;
    if (cfg) {
      const baseUrl =
        process.env.NEXT_PUBLIC_BASE_URL || "https://leadforgedigital.com.br";
      try {
        await sendEmail({
          to: row.requesterEmail,
          subject: triageSubject(row, cfg),
          html: renderTriageEmail(row, cfg, {
            approvalUrl: result.approvalToken
              ? `${baseUrl}/chamados/aprovacao?t=${result.approvalToken}`
              : null,
          }),
        });
        emailSent = true;
      } catch {
        // Triagem já está gravada — a falha vira aviso, nunca rollback.
      }
    }

    return NextResponse.json({
      ticket,
      decision: result.decision,
      emailSent,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
