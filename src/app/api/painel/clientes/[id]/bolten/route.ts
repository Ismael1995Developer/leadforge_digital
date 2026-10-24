/**
 * GET /api/painel/clientes/[id]/bolten — estado do vínculo do cliente com um
 * projeto Bolten. Só banco: nenhuma chamada à Bolten. `canManage` diz à tela
 * se mostra as ações (as rotas de ação exigem admin de qualquer jeito).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getBoltenStatus } from "@backend/lib/integracoes/bolten-link";
import { boltenScope } from "./scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const status = await getBoltenStatus(await boltenScope(id));
    return NextResponse.json({
      bolten: {
        ...status,
        canManage: user.via !== "api-key" && user.role === "admin",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
