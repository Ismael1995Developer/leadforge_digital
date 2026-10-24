/** GET/PUT /api/painel/whatsapp/[account]/inbox/settings */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import {
  getInboxSettings,
  updateInboxSettings,
} from "@backend/lib/whatsapp/inbox/repository";
import type { WaInboxSettings } from "@backend/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { account } = await params;
  return guardAndRun(account, async ({ account }) => ({
    settings: await getInboxSettings(account),
  }));
}

export async function PUT(req: NextRequest, { params }: Params) {
  const { account } = await params;
  const body = (await req.json().catch(() => ({}))) as Partial<WaInboxSettings>;
  return guardAndRun(
    account,
    async ({ account }) => ({
      settings: await updateInboxSettings(account, body),
    }),
    { admin: true },
  );
}
