/**
 * GET /api/painel/clientes/[id]/recorrencia — status da recorrência do
 * cliente e a próxima cobrança (PR 4C.2). Os dados vêm da série de Invoices,
 * nunca do Deal. Somente leitura.
 *
 * Mesma autoridade da lista de faturas da ficha do cliente (autenticado,
 * tenant e espaço da sessão, `showCrm`); o cliente é conferido contra os dois.
 */

import { NextRequest, NextResponse } from "next/server";
import { NotFoundError, handleApiError } from "@backend/lib/api";
import { requireAuth } from "@backend/lib/auth-guard";
import { getClientRecurrenceView } from "@backend/lib/ciclo-vida/recorrencia-view";
import { prisma } from "@backend/lib/prisma";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const [tenantId, space] = await Promise.all([
      getCurrentTenantId(),
      getActiveSpace(),
    ]);
    if (!space.showCrm) throw new NotFoundError("Cliente não encontrado.");
    const client = await prisma.client.findFirst({
      where: { id, tenantId, space: space.id, deletedAt: null },
      select: { id: true },
    });
    if (!client) throw new NotFoundError("Cliente não encontrado.");
    return NextResponse.json({
      recurrence: await getClientRecurrenceView({
        tenantId,
        space: space.id,
        clientId: client.id,
      }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
