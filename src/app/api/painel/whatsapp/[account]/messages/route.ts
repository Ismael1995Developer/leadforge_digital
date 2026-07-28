/**
 * GET /api/painel/whatsapp/[account]/messages?jid=&limit= — histórico de uma
 * conversa. Lê do Postgres (espelho durável, sem limite de histórico) em vez
 * do cache do gateway — ver src/lib/whatsapp/sync/repository.ts.
 */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@/lib/whatsapp/guard";
import { listMessages } from "@/lib/whatsapp/sync/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const { account } = await params;
  const jid = req.nextUrl.searchParams.get("jid") ?? "";
  const limit = Number(req.nextUrl.searchParams.get("limit") ?? "50") || 50;
  return guardAndRun(account, async ({ account }) => ({
    messages: await listMessages(account, jid, limit),
  }));
}
