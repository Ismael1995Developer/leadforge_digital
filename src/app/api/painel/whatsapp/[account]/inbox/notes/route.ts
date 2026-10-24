/** POST /api/painel/whatsapp/[account]/inbox/notes?jid= */

import type { NextRequest } from "next/server";
import { BadRequestError } from "@backend/lib/api";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import { addInboxNote } from "@backend/lib/whatsapp/inbox/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { account } = await params;
  const body = (await req.json().catch(() => ({}))) as { text?: string };
  return guardAndRun(account, async ({ account, user }) => {
    const jid = req.nextUrl.searchParams.get("jid")?.trim();
    if (!jid) throw new BadRequestError("jid obrigatorio.");
    return { note: await addInboxNote(account, jid, body.text ?? "", user) };
  });
}
