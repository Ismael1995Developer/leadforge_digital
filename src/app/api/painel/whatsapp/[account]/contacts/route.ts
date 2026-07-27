/**
 * GET /api/painel/whatsapp/[account]/contacts — contatos da conta.
 * Lê do Postgres em vez do cache do gateway — ver
 * src/lib/whatsapp/sync/repository.ts.
 */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@/lib/whatsapp/guard";
import { listContacts } from "@/lib/whatsapp/sync/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { account } = await params;
  return guardAndRun(account, async ({ account }) => ({
    contacts: await listContacts(account),
  }));
}
