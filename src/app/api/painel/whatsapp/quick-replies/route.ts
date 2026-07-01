/**
 * Atalhos de mensagem rápida do WhatsApp (por espaço).
 * GET  — lista os atalhos do espaço (?space= ou o espaço ativo). Qualquer usuário
 *        com acesso ao espaço (colaboradores usam no chat).
 * POST — cria um atalho (admin).
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAuth, requireAdmin } from "@/lib/auth-guard";
import { ForbiddenError, handleApiError } from "@/lib/api";
import { getActiveSpaceId, getAllowedSpaceIds } from "@/lib/spaces/server";
import { isSpaceId } from "@/lib/spaces/config";
import {
  createQuickReply,
  listQuickReplies,
} from "@/lib/whatsapp/quick-replies/repository";
import { createQuickReplySchema } from "@/lib/whatsapp/quick-replies/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const allowed = await getAllowedSpaceIds();
    const requested = req.nextUrl.searchParams.get("space");

    let space: string;
    if (requested) {
      if (!isSpaceId(requested) || !allowed.includes(requested)) {
        throw new ForbiddenError("Sem acesso a este espaço.");
      }
      space = requested;
    } else {
      space = await getActiveSpaceId();
    }

    return NextResponse.json({ quickReplies: await listQuickReplies(space) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
    const parsed = createQuickReplySchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const allowed = await getAllowedSpaceIds();
    if (!isSpaceId(parsed.data.space) || !allowed.includes(parsed.data.space)) {
      throw new ForbiddenError("Sem acesso a este espaço.");
    }
    return NextResponse.json(
      { quickReply: await createQuickReply(parsed.data) },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error);
  }
}
