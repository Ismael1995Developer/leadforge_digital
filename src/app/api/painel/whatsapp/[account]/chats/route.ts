/**
 * GET /api/painel/whatsapp/[account]/chats — sem query params: comportamento
 * histórico (todos os chats do espaço, sem paginação — usado pela lista ao
 * vivo do WhatsAppProvider). Com `status`/`department`/`assigneeId`/`tag`/
 * `unread`/`groups`/`q`/`before`/`limit`: busca filtrada e paginada no servidor
 * (cursor por `lastMessageAt`, mesmo padrão de `before` em /messages).
 */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@/lib/whatsapp/guard";
import {
  enrichChatsWithInbox,
  findChatJidsByInboxFilters,
} from "@/lib/whatsapp/inbox/repository";
import { listChats } from "@/lib/whatsapp/sync/repository";
import type { WaInboxStatus } from "@/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

const VALID_STATUSES: WaInboxStatus[] = [
  "novo",
  "aguardando",
  "em_atendimento",
  "pendente",
  "encerrado",
];

export async function GET(req: NextRequest, { params }: Params) {
  const { account } = await params;
  return guardAndRun(account, async ({ account }) => {
    const sp = req.nextUrl.searchParams;
    const statusParam = sp.get("status");
    const status =
      statusParam && VALID_STATUSES.includes(statusParam as WaInboxStatus)
        ? (statusParam as WaInboxStatus)
        : undefined;
    const department = sp.get("department")?.trim() || undefined;
    const assigneeId = sp.get("assigneeId")?.trim() || undefined;
    const tag = sp.get("tag")?.trim() || undefined;
    const unreadOnly = sp.get("unread") === "1";
    const groupsOnly = sp.get("groups") === "1";
    const q = sp.get("q")?.trim() || undefined;
    const before = Number(sp.get("before")) || undefined;
    const since = Number(sp.get("since")) || undefined;
    const limit = Number(sp.get("limit")) || undefined;

    const chatJidIn = await findChatJidsByInboxFilters(account, {
      status,
      department,
      assigneeId,
      tag,
    });

    const page = await listChats(account, {
      q,
      unreadOnly,
      groupsOnly,
      chatJidIn: chatJidIn ?? undefined,
      before,
      since,
      limit,
    });

    return {
      chats: await enrichChatsWithInbox(account, page.chats),
      nextCursor: page.nextCursor,
    };
  });
}
