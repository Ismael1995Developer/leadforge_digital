/**
 * POST /api/painel/whatsapp/[account]/sync/resync — redispara o envio do
 * snapshot local (conversas/contatos/mensagens) pro Postgres, sem exigir uma
 * reconexão completa. Admin-only, mesma cautela de connect/logout.
 */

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
      gwJson<{ ok: boolean }>(`/sessions/${account}/sync/resync`, {
        method: "POST",
      }),
    { admin: true },
  );
}
