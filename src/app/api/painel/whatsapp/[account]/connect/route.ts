/** POST /api/painel/whatsapp/[account]/connect — inicia/retoma a sessão (QR via SSE). */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@/lib/whatsapp/guard";
import { gwJson } from "@/lib/whatsapp/gateway";
import type { SessionState } from "@/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  const { account } = await params;
  return guardAndRun(
    account,
    ({ account }) =>
      gwJson<{ state: SessionState }>(`/sessions/${account}/start`, {
        method: "POST",
      }),
    { admin: true },
  );
}
