/**
 * POST /api/painel/whatsapp/[account]/send-voice — envia uma nota de voz.
 * Recebe multipart (file, jid) e repassa os bytes ao gateway, que transcodifica
 * para ogg/opus e envia como ptt (voice note).
 */

import { type NextRequest, NextResponse } from "next/server";
import { assertAccountAccess } from "@backend/lib/whatsapp/guard";
import { handleApiError } from "@backend/lib/api";
import { GatewayError, gwSendVoice } from "@backend/lib/whatsapp/gateway";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { account } = await params;

  let sessionId: string;
  try {
    const ctx = await assertAccountAccess(account);
    sessionId = ctx.account;
  } catch (error) {
    return handleApiError(error);
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json(
      { error: "Formulário inválido." },
      { status: 400 },
    );
  }

  const file = form.get("file");
  const jid = String(form.get("jid") ?? "");
  const quotedId = String(form.get("quotedId") ?? "");
  if (!(file instanceof File) || !jid) {
    return NextResponse.json(
      { error: "áudio e jid obrigatórios" },
      { status: 400 },
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  try {
    const data = await gwSendVoice(
      sessionId,
      buffer,
      jid,
      quotedId || undefined,
    );
    return NextResponse.json(data);
  } catch (error) {
    if (error instanceof GatewayError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    return handleApiError(error);
  }
}
