/** POST /api/painel/whatsapp/[account]/logout — encerra a sessão e apaga as credenciais. */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import { gwJson } from "@backend/lib/whatsapp/gateway";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  const { account } = await params;
  return guardAndRun(
    account,
    ({ account }) =>
      gwJson<{ ok: boolean }>(`/sessions/${account}/logout`, {
        method: "POST",
      }),
    { admin: true },
  );
}
