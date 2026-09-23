import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { sendDealCommercialEmail } from "@/lib/crm/commercial-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  recipient: z.string().trim().email("Destinatário inválido").max(320),
  subject: z.string().trim().min(1, "Informe o assunto").max(200),
  body: z.string().trim().min(1, "Escreva a mensagem").max(20_000),
  templateId: z.string().trim().min(1).max(80).optional(),
  idempotencyKey: z.string().uuid("Chave de envio inválida"),
});

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const parsed = schema.parse(await req.json());
    const result = await sendDealCommercialEmail(id, parsed, user.id);
    return NextResponse.json({ ok: true, duplicate: result.duplicate });
  } catch (error) {
    return handleApiError(error);
  }
}
