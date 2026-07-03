/** POST /api/painel/whatsapp/[account]/send — envia texto: { jid, text }. */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@/lib/whatsapp/guard";
import { gwJson } from "@/lib/whatsapp/gateway";
import type { WaMessage } from "@/lib/whatsapp/types";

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
  return guardAndRun(account, ({ account }) =>
    gwJson<{ message: WaMessage }>(`/sessions/${account}/send`, {
      method: "POST",
      body: JSON.stringify({
        jid: body.jid,
        text: body.text,
        quotedId: body.quotedId,
      }),
    }),
  );
}
