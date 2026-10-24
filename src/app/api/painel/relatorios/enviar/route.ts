import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { sendEmail } from "@backend/lib/email";
import { rateLimit } from "@backend/lib/rate-limit";
import { logInfo, logWarn } from "@backend/lib/observability/logger";
import {
  assertReportAvailable,
  resolveReportContext,
} from "@backend/lib/relatorios/context";
import {
  buildReportSnapshot,
  reportFileName,
} from "@backend/lib/relatorios/export-snapshot";
import {
  renderReportEmailHtml,
  renderReportEmailText,
  reportEmailSubject,
} from "@backend/lib/relatorios/report-email";
import { renderReportPdf } from "@backend/lib/relatorios/report-pdf";
import { reportEmailBodySchema } from "@backend/lib/relatorios/validation";
import {
  externalRecipients,
  INTERNAL_REPORT_RECIPIENTS_MESSAGE,
  isInternalOnlyReport,
} from "@backend/lib/relatorios/recipients";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Envios por usuário por hora — relatório pesa (agregações + PDF). */
const EMAILS_PER_HOUR = 10;

/**
 * POST /api/painel/relatorios/enviar
 * Body: { tipo, from, to, userId?, projectPlanId?, recipients[], message?, attachPdf }
 *
 * O conteúdo é o snapshot da sessão (tenant/espaço do cookie, financeiro só
 * para admin, Jornada do colaborador travada nele) — o corpo da requisição
 * só escolhe tipo, período e filtros, nunca dados. Destinatários validados
 * (formato, sem quebra de linha, no máximo 10, sem repetição). A trilha
 * registra tipo, período e QUANTIDADE de destinatários — nunca os e-mails.
 */
export async function POST(req: NextRequest) {
  try {
    const me = await requireAuth();
    const body = await req.json().catch(() => null);
    const parsed = reportEmailBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const { tipo, recipients, message, attachPdf, ...filters } = parsed.data;
    const ctx = await resolveReportContext(me);
    assertReportAvailable(ctx.space, tipo);

    const limit = rateLimit(
      `relatorios:email:${me.id}`,
      EMAILS_PER_HOUR,
      60 * 60 * 1000,
    );
    if (!limit.ok) {
      return NextResponse.json(
        { error: "Muitos envios de relatório. Tente novamente mais tarde." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        },
      );
    }

    const to = [...new Set(recipients)];
    // Relatório com executor/colaborador só vai a usuário da equipe.
    if (isInternalOnlyReport(tipo)) {
      const outside = await externalRecipients(ctx.tenantId, to);
      if (outside.length > 0) {
        return NextResponse.json(
          { error: INTERNAL_REPORT_RECIPIENTS_MESSAGE },
          { status: 403 },
        );
      }
    }
    const snapshot = await buildReportSnapshot(tipo, ctx, filters);
    const senderName = me.name?.trim() || "Equipe";
    const attachments = attachPdf
      ? [
          {
            filename: reportFileName(tipo, filters),
            content: Buffer.from(await renderReportPdf(snapshot)),
            contentType: "application/pdf",
          },
        ]
      : undefined;

    const result = await sendEmail({
      to,
      subject: reportEmailSubject(snapshot),
      html: renderReportEmailHtml(snapshot, {
        senderName,
        message,
        pdfAttached: Boolean(attachments),
      }),
      text: renderReportEmailText(snapshot, { senderName, message }),
      attachments,
      senderProfile: "UPDATES",
    });

    const trail = {
      scope: "relatorios",
      tenantId: ctx.tenantId,
      space: ctx.space.id,
      userId: me.id,
      metadata: {
        tipo,
        from: filters.from,
        to: filters.to,
        recipientCount: to.length,
        attachPdf: Boolean(attachments),
      },
    };
    if (!result.success) {
      await logWarn({
        ...trail,
        action: "report.email_failed",
        message: "Falha ao enviar relatório por e-mail.",
      });
      return NextResponse.json(
        { error: "Não foi possível enviar o e-mail agora." },
        { status: 502 },
      );
    }
    await logInfo({
      ...trail,
      action: "report.email_sent",
      message: "Relatório enviado por e-mail.",
    });
    return NextResponse.json({ ok: true, sent: to.length });
  } catch (error) {
    return handleApiError(error);
  }
}
