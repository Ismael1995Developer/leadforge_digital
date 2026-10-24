import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getDeal } from "@backend/lib/crm/repository";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { incrementTemplateUsage } from "@backend/lib/templates/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  jid: z.string().trim().min(1),
  text: z.string().trim().min(1).max(5000),
  contactName: z.string().trim().max(180).optional(),
  templateId: z.string().trim().max(40).optional(),
});

/**
 * POST /api/painel/crm/[id]/whatsapp — registra na timeline do negócio que
 * uma mensagem foi enviada (o envio em si já aconteceu no browser, via
 * lib/whatsapp/client.ts — a mesma rota que o atendimento usa). Best-effort:
 * o envio já é considerado bem-sucedido antes desta chamada.
 */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const deal = await getDeal(id);
    if (!deal) throw new NotFoundError("Negócio não encontrado");

    const parsed = bodySchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const { jid, text, contactName, templateId } = parsed.data;

    await logCommercialEvent({
      tenantId: deal.tenantId,
      space: deal.space,
      type: "deal.whatsapp_sent",
      message: `WhatsApp enviado${contactName ? ` para ${contactName}` : ""}: "${text.slice(0, 140)}${text.length > 140 ? "…" : ""}"`,
      dealId: deal.id,
      userId: user.id,
      metadata: { jid, templateId: templateId ?? null },
    });

    if (templateId) {
      await incrementTemplateUsage(templateId).catch(() => undefined);
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
