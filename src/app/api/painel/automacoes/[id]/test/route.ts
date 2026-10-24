/**
 * POST /api/painel/automacoes/[id]/test — botão "Testar conexão": dispara um
 * evento de teste assinado (HMAC) pro webhook do n8n, sem publicar/executar
 * nada de negócio. `requireAuth()` (mesmo nível de `executar`) — testar não
 * expõe nem altera o webhook, então não exige admin.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getAutomation } from "@backend/lib/automacoes/repository";
import { dispatchTestEvent } from "@backend/lib/social-publications/dispatch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const automation = await getAutomation(id);
    if (!automation) throw new NotFoundError("Automação não encontrada");

    const result = await dispatchTestEvent(automation);
    return NextResponse.json(result, { status: result.ok ? 200 : 502 });
  } catch (error) {
    return handleApiError(error);
  }
}
