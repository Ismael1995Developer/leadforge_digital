/** POST /api/painel/whatsapp/[account]/presence — avisa que estamos digitando: { jid, presence }. */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import { gwJson } from "@backend/lib/whatsapp/gateway";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { account } = await params;
  const body = (await req.json().catch(() => ({}))) as {
    jid?: string;
    presence?: "composing" | "paused";
  };
  return guardAndRun(account, ({ account }) =>
    gwJson<{ ok: boolean }>(`/sessions/${account}/presence`, {
      method: "POST",
      body: JSON.stringify({ jid: body.jid, presence: body.presence }),
    }),
  );
}
