/** PATCH/DELETE /api/painel/whatsapp/[account]/inbox/notes/[noteId]?jid= */

import type { NextRequest } from "next/server";
import { BadRequestError } from "@backend/lib/api";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import {
  softDeleteInboxNote,
  updateInboxNote,
} from "@backend/lib/whatsapp/inbox/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string; noteId: string }> };

function jidFrom(req: NextRequest): string {
  const jid = req.nextUrl.searchParams.get("jid")?.trim();
  if (!jid) throw new BadRequestError("jid obrigatorio.");
  return jid;
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const { account, noteId } = await params;
  const body = (await req.json().catch(() => ({}))) as { text?: string };
  return guardAndRun(account, async ({ account, user }) => ({
    note: await updateInboxNote(
      account,
      jidFrom(req),
      noteId,
      body.text ?? "",
      user,
    ),
  }));
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const { account, noteId } = await params;
  return guardAndRun(account, async ({ account, user }) => {
    await softDeleteInboxNote(account, jidFrom(req), noteId, user);
    return { ok: true };
  });
}
