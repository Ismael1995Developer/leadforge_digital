/** GET/PATCH /api/painel/whatsapp/[account]/inbox?jid= */

import type { NextRequest } from "next/server";
import { BadRequestError } from "@backend/lib/api";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import {
  getInboxDetails,
  updateInboxConversation,
} from "@backend/lib/whatsapp/inbox/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

function jidFrom(req: NextRequest): string {
  const jid = req.nextUrl.searchParams.get("jid")?.trim();
  if (!jid) throw new BadRequestError("jid obrigatorio.");
  return jid;
}

export async function GET(req: NextRequest, { params }: Params) {
  const { account } = await params;
  return guardAndRun(account, async ({ account }) =>
    getInboxDetails(account, jidFrom(req)),
  );
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const { account } = await params;
  const body = (await req.json().catch(() => ({}))) as {
    status?: unknown;
    department?: unknown;
    assigneeId?: string | null;
    tagNames?: unknown;
  };
  return guardAndRun(account, async ({ account, user }) => ({
    conversation: await updateInboxConversation(
      account,
      jidFrom(req),
      body,
      user,
    ),
  }));
}
