/** GET /api/painel/whatsapp/[account]/status — estado atual da conta (inclui o QR). */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import { gwJson } from "@backend/lib/whatsapp/gateway";
import type { SessionState } from "@backend/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { account } = await params;
  return guardAndRun(account, ({ account }) =>
    gwJson<{ state: SessionState }>(`/sessions/${account}/status`),
  );
}
