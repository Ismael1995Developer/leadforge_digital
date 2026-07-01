/** GET /api/painel/whatsapp/[account]/messages?jid=&limit= — histórico de uma conversa. */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@/lib/whatsapp/guard";
import { gwJson } from "@/lib/whatsapp/gateway";
import type { WaMessage } from "@/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const { account } = await params;
  const jid = req.nextUrl.searchParams.get("jid") ?? "";
  const limit = req.nextUrl.searchParams.get("limit") ?? "50";
  const query = `jid=${encodeURIComponent(jid)}&limit=${encodeURIComponent(limit)}`;
  return guardAndRun(account, ({ account }) =>
    gwJson<{ messages: WaMessage[] }>(`/sessions/${account}/messages?${query}`),
  );
}
