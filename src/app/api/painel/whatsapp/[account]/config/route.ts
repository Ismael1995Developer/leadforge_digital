/**
 * GET  /api/painel/whatsapp/[account]/config — config da conta (nome/auto-reply/
 *      envio pausado).
 * PUT  — atualiza a config (admin).
 */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import { gwJson } from "@backend/lib/whatsapp/gateway";
import type { WaAccountConfig } from "@backend/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { account } = await params;
  return guardAndRun(account, ({ account }) =>
    gwJson<{ config: WaAccountConfig }>(`/sessions/${account}/config`),
  );
}

export async function PUT(req: NextRequest, { params }: Params) {
  const { account } = await params;
  const body = (await req.json().catch(() => ({}))) as Partial<WaAccountConfig>;
  return guardAndRun(
    account,
    ({ account }) =>
      gwJson<{ config: WaAccountConfig }>(`/sessions/${account}/config`, {
        method: "PUT",
        body: JSON.stringify({
          displayName: body.displayName,
          autoReply: body.autoReply,
          autoReplyText: body.autoReplyText,
          notify: body.notify,
          // Pausar/retomar o envio da conta (só admin, como o resto da config).
          sendPaused:
            typeof body.sendPaused === "boolean" ? body.sendPaused : undefined,
        }),
      }),
    { admin: true },
  );
}
