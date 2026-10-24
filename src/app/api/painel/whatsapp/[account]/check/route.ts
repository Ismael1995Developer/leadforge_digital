/** GET /api/painel/whatsapp/[account]/check?number= — valida número no WhatsApp. */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import { gwJson } from "@backend/lib/whatsapp/gateway";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const { account } = await params;
  const number = req.nextUrl.searchParams.get("number") ?? "";
  return guardAndRun(account, ({ account }) =>
    gwJson<{ exists: boolean; jid?: string }>(
      `/sessions/${account}/check?number=${encodeURIComponent(number)}`,
    ),
  );
}
