import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getJornada } from "@backend/lib/jornada/repository";
import {
  renderJornadaReportHtml,
  renderJornadaReportText,
  reportSubject,
  inferReportKind,
} from "@backend/lib/jornada/report";
import { sendEmail } from "@backend/lib/email";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getSpace } from "@backend/lib/spaces/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const schema = z.object({
  from: z.string().regex(DATE_RE, "Data inicial inválida"),
  to: z.string().regex(DATE_RE, "Data final inválida"),
  userId: z.string().max(40).optional(),
  to_email: z.string().trim().email("E-mail inválido").max(180),
  personName: z.string().trim().max(120).optional(),
});

/**
 * POST /api/painel/jornada/relatorio — monta o relatório do período e envia por
 * e-mail. Admin pode emitir de qualquer colaborador (ou consolidado); o
 * colaborador é sempre travado na própria jornada.
 */
export async function POST(req: NextRequest) {
  try {
    const me = await requireAuth();
    const body = await req.json();

    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const { from, to, userId, to_email, personName } = parsed.data;
    const [start, end] = from <= to ? [from, to] : [to, from];

    // Escopo: colaborador só a si; admin escolhe userId ou "" (consolidado).
    const targetUserId = me.role === "admin" ? userId || undefined : me.id;

    const dto = await getJornada(start, end, targetUserId);
    const spaceName = getSpace(await getActiveSpaceId()).name;
    const meta = {
      personName:
        personName || (targetUserId ? "Colaborador" : `Equipe ${spaceName}`),
      kindLabel: inferReportKind(start, end),
      spaceName,
    };

    const result = await sendEmail({
      to: to_email,
      subject: reportSubject(dto, meta),
      html: renderJornadaReportHtml(dto, meta),
      text: renderJornadaReportText(dto, meta),
      senderProfile: "UPDATES",
    });

    if (!result.success) {
      return NextResponse.json(
        { error: result.error || "Não foi possível enviar o e-mail." },
        { status: 502 },
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
