/** GET /api/painel/whatsapp/[account]/contacts — contatos em cache da conta. */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@/lib/whatsapp/guard";
import { gwJson } from "@/lib/whatsapp/gateway";
import type { WaContact } from "@/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { account } = await params;
  return guardAndRun(account, ({ account }) =>
    gwJson<{ contacts: WaContact[] }>(`/sessions/${account}/contacts`),
  );
}
