/** GET /api/painel/whatsapp/[account]/chats — lista as conversas em cache. */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@/lib/whatsapp/guard";
import { GatewayError, gwJson } from "@/lib/whatsapp/gateway";
import { enrichChatsWithInbox } from "@/lib/whatsapp/inbox/repository";
import { listSyncedChats } from "@/lib/whatsapp/sync-repository";
import type { WaChat } from "@/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { account } = await params;
  return guardAndRun(account, async ({ account }) => {
    let chats: WaChat[];
    try {
      const data = await gwJson<{ chats: WaChat[] }>(
        `/sessions/${account}/chats`,
      );
      chats = data.chats;
    } catch (error) {
      if (error instanceof GatewayError && error.status >= 502) {
        chats = await listSyncedChats(account);
        return {
          chats: await enrichChatsWithInbox(account, chats),
          fallback: "postgres",
        };
      }
      throw error;
    }
    return { chats: await enrichChatsWithInbox(account, chats) };
  });
}
