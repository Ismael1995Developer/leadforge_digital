/**
 * Fluxos automáticos do WhatsApp (por espaço) — só admin (diferente dos
 * atalhos de mensagem rápida, que colaboradores também usam). Mesma
 * permissão do resto do WhatsApp: `spaces ∩ whatsappSpaces` (ver
 * lib/whatsapp/guard.ts) — admin já vê todos os espaços de qualquer forma,
 * mas mantém o modelo consistente com as demais rotas do módulo.
 * GET  — lista os fluxos do espaço (?space= ou o espaço ativo).
 * POST — cria um fluxo.
 */

import { type NextRequest, NextResponse } from "next/server";
import { ForbiddenError, handleApiError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { isSpaceId } from "@backend/lib/spaces/config";
import { getAllowedWhatsAppSpaceIds } from "@backend/lib/whatsapp/guard";
import { createFlow, listFlows } from "@backend/lib/whatsapp/flows/repository";
import { createFlowSchema } from "@backend/lib/whatsapp/flows/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const access = await requireTenantAdmin();
    const allowed = getAllowedWhatsAppSpaceIds(access.user);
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

    return NextResponse.json({ flows: await listFlows(space) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const access = await requireTenantAdmin();
    const parsed = createFlowSchema.safeParse(await req.json());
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
      { flow: await createFlow(parsed.data) },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error);
  }
}
