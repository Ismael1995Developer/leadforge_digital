/** POST /api/painel/whatsapp/[account]/send — envia texto: { jid, text }. */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import { getWhatsAppProvider } from "@backend/lib/channels/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { account } = await params;
  const body = (await req.json().catch(() => ({}))) as {
    jid?: string;
    text?: string;
    quotedId?: string;
  };
  return guardAndRun(account, async ({ account, user }) => {
    const provider = await getWhatsAppProvider(account, user.tenantId);
    const message = await provider.sendText({
      recipientId: body.jid ?? "",
      text: body.text ?? "",
      quotedMessageId: body.quotedId,
      sender: {
        userId: user.id,
        userName: user.name ?? undefined,
        type: "agent",
      },
    });
    return { message };
  });
}
