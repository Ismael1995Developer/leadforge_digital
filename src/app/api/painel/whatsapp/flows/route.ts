/**
 * Fluxos automáticos do WhatsApp (por espaço) — só admin (diferente dos
 * atalhos de mensagem rápida, que colaboradores também usam).
 * GET  — lista os fluxos do espaço (?space= ou o espaço ativo).
 * POST — cria um fluxo.
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { ForbiddenError, handleApiError } from "@/lib/api";
import { getActiveSpaceId, getAllowedSpaceIds } from "@/lib/spaces/server";
import { isSpaceId } from "@/lib/spaces/config";
import { createFlow, listFlows } from "@/lib/whatsapp/flows/repository";
import { createFlowSchema } from "@/lib/whatsapp/flows/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
    const requested = req.nextUrl.searchParams.get("space");

    let space: string;
    if (requested) {
      const allowed = await getAllowedSpaceIds();
      if (!isSpaceId(requested) || !allowed.includes(requested)) {
        throw new ForbiddenError("Sem acesso a este espaço.");
      }
      space = requested;
    } else {
      space = await getActiveSpaceId();
    }

    return NextResponse.json({ flows: await listFlows(space) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
    const parsed = createFlowSchema.safeParse(await req.json());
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
      { flow: await createFlow(parsed.data) },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error);
  }
}
