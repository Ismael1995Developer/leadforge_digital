import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  previewDealCommercialEmailDispatch,
  sendDealCommercialEmail,
} from "@backend/lib/crm/commercial-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noHeaderInjection = (v: string) => !/[\r\n]/.test(v);

const schema = z.object({
  recipient: z.string().trim().email("Destinatário inválido").max(320),
  subject: z
    .string()
    .trim()
    .min(1, "Informe o assunto")
    .max(200)
    .refine(noHeaderInjection, "Assunto não pode conter quebra de linha"),
  body: z.string().trim().min(1, "Escreva a mensagem").max(20_000),
  templateId: z.string().trim().min(1).max(80).optional(),
  idempotencyKey: z.string().uuid("Chave de envio inválida"),
});

type Params = { params: Promise<{ id: string }> };

/** Prévia de CC/remetente para a confirmação — sem SMTP. */
export async function GET(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const recipient = req.nextUrl.searchParams.get("recipient")?.trim() ?? "";
    if (!recipient || !z.string().email().safeParse(recipient).success) {
      return NextResponse.json(
        { error: "Informe um destinatário válido para prévia." },
        { status: 400 },
      );
    }
    const preview = await previewDealCommercialEmailDispatch(id, recipient);
    return NextResponse.json(preview);
  } catch (error) {
    return handleApiError(error);
  }
}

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
