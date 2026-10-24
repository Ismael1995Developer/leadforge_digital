/**
 * POST /api/painel/whatsapp/[account]/delete-message — apaga uma mensagem:
 * { jid, mid, mode: "me" | "everyone" }.
 */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import { gwJson } from "@backend/lib/whatsapp/gateway";
import type { WaMessage } from "@backend/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { account } = await params;
  const body = (await req.json().catch(() => ({}))) as {
    jid?: string;
    mid?: string;
    mode?: "me" | "everyone";
  };
  return guardAndRun(account, ({ account }) =>
    gwJson<{ message: WaMessage }>(`/sessions/${account}/delete-message`, {
      method: "POST",
      body: JSON.stringify({
        jid: body.jid,
        mid: body.mid,
        mode: body.mode,
      }),
    }),
  );
}
