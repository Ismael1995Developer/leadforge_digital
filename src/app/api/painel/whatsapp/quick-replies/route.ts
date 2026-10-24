/**
 * Atalhos de mensagem rápida do WhatsApp (por espaço).
 * GET  — lista os atalhos do espaço (?space= ou o espaço ativo). Mesma
 *        permissão do resto do WhatsApp: `spaces ∩ whatsappSpaces` (ver
 *        lib/whatsapp/guard.ts) — acesso geral ao espaço sozinho não basta,
 *        senão um colaborador sem WhatsApp liberado veria os atalhos usados
 *        no chat de um espaço que ele nem consegue abrir.
 * POST — cria um atalho (admin).
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { ForbiddenError, handleApiError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { isSpaceId } from "@backend/lib/spaces/config";
import { getAllowedWhatsAppSpaceIds } from "@backend/lib/whatsapp/guard";
import {
  createQuickReply,
  listQuickReplies,
} from "@backend/lib/whatsapp/quick-replies/repository";
import { createQuickReplySchema } from "@backend/lib/whatsapp/quick-replies/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuth();
    const allowed = getAllowedWhatsAppSpaceIds(user);
    const requested = req.nextUrl.searchParams.get("space");

    let space: string;
    if (requested) {
      if (!isSpaceId(requested) || !allowed.includes(requested)) {
        throw new ForbiddenError("Sem acesso a este espaço.");
      }
      space = requested;
    } else {
      const active = await getActiveSpaceId();
      if (!allowed.includes(active)) {
        throw new ForbiddenError("Sem acesso a este espaço.");
      }
      space = active;
    }

    return NextResponse.json({ quickReplies: await listQuickReplies(space) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const access = await requireTenantAdmin();
    const parsed = createQuickReplySchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const allowed = getAllowedWhatsAppSpaceIds(access.user);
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
