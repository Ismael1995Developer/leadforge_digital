import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api";
import { requireFinance } from "@/lib/financeiro/authz";
import {
  approveConsolidation,
  executeConsolidation,
  rejectConsolidation,
  revertConsolidation,
} from "@/lib/financeiro/consolidation";
import { assertHumanFinanceAdmin } from "@/lib/financeiro/consolidation-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z
  .object({
    action: z.enum(["approve", "reject", "execute", "revert"]),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

/**
 * POST — decide ou emite uma proposta. Aprovar e emitir são AÇÕES SEPARADAS,
 * cada uma com sua chamada. Só administrador humano por sessão; chave de
 * agente é recusada. Nenhum valor monetário vem do corpo.
 */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("write");
    assertHumanFinanceAdmin(access);
    const { id } = await params;
    const input = bodySchema.parse(await req.json());
    const scope = { tenantId: access.tenantId, space: access.space.id };
    const actor = { id: access.user.id, name: access.user.name };

    switch (input.action) {
      case "approve":
        return NextResponse.json(await approveConsolidation(scope, actor, id));
      case "reject":
        return NextResponse.json({
          consolidation: await rejectConsolidation(
            scope,
            actor,
            id,
            input.reason,
          ),
        });
      case "execute":
        return NextResponse.json(await executeConsolidation(scope, actor, id));
      case "revert":
        return NextResponse.json({
          consolidation: await revertConsolidation(
            scope,
            actor,
            id,
            input.reason ?? "",
          ),
        });
    }
  } catch (error) {
    return handleApiError(error);
  }
}
