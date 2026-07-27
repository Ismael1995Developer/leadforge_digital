/**
 * GET /api/painel/whatsapp/[account]/chats — lista as conversas.
 * Lê do Postgres (espelho durável, sem limite de histórico) em vez do cache
 * do gateway — ver src/lib/whatsapp/sync/repository.ts.
 */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@/lib/whatsapp/guard";
import { listChats } from "@/lib/whatsapp/sync/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { account } = await params;
  return guardAndRun(account, async ({ account }) => ({
    chats: await listChats(account),
  }));
}
