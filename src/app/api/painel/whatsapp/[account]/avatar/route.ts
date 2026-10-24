/** GET /api/painel/whatsapp/[account]/avatar?jid= — URL da foto de perfil (ou null). */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import { gwJson } from "@backend/lib/whatsapp/gateway";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const { account } = await params;
  const jid = req.nextUrl.searchParams.get("jid") ?? "";
  return guardAndRun(account, ({ account }) =>
    gwJson<{ url: string | null }>(
      `/sessions/${account}/avatar?jid=${encodeURIComponent(jid)}`,
    ),
  );
}
