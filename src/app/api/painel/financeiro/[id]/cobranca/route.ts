import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { sendChargeEmail, getOrCreateChargeLink } from "@backend/lib/cobranca";
import { requireFinance } from "@backend/lib/financeiro/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/painel/financeiro/[id]/cobranca — envia (ou só gera) o link de
 * cobrança de uma fatura a receber. `?send=0` (ou body { send: false }) só
 * retorna o link (pra copiar e mandar por WhatsApp) sem disparar o e-mail.
 */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireFinance("write");
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const linkOnly =
      req.nextUrl.searchParams.get("send") === "0" || body?.send === false;

    if (linkOnly) {
      const link = await getOrCreateChargeLink(id);
      return NextResponse.json({ link, sent: false });
    }

    const { link, sentTo } = await sendChargeEmail(id);
    return NextResponse.json({ link, sentTo, sent: true });
  } catch (error) {
    return handleApiError(error);
  }
}
