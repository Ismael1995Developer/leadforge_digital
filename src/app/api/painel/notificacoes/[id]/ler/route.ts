/**
 * POST /api/painel/notificacoes/[id]/ler — marca UMA notificação como lida.
 * Sempre escopado ao usuário autenticado (`markNotificationRead` filtra por
 * `userId`) — um `id` de outro usuário dá 404, nunca 200 nem 403 (não
 * confirma a existência do registro alheio).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { markNotificationRead } from "@/lib/notificacoes/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    await markNotificationRead(id, user.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
