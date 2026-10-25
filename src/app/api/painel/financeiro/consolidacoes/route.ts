import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api";
import { requireFinance } from "@/lib/financeiro/authz";
import {
  listConsolidationCandidates,
  listConsolidations,
  previewConsolidation,
  proposeConsolidation,
} from "@/lib/financeiro/consolidation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const id = z.string().trim().min(1).max(40);
const date = z.string().regex(/^d{4}-d{2}-d{2}$/);

const previewSchema = z
  .object({
    mode: z.literal("preview"),
    clientId: id,
    sourceInvoiceIds: z.array(id).min(1).max(24),
  })
  .strict();
const proposeSchema = z
  .object({
    mode: z.literal("propose"),
    clientId: id,
    sourceInvoiceIds: z.array(id).min(2).max(24),
    dueDate: date,
  })
  .strict();

/** GET ?clientId= — propostas do espaço (somente leitura). */
export async function GET(req: NextRequest) {
  try {
    const access = await requireFinance("read");
    const clientId = req.nextUrl.searchParams.get("clientId") ?? undefined;
    const scope = { tenantId: access.tenantId, space: access.space.id };
    const [items, candidates] = await Promise.all([
      listConsolidations(scope, { clientId }),
      clientId ? listConsolidationCandidates(scope, clientId) : [],
    ]);
    return NextResponse.json({ items, candidates });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * POST — `mode: "preview"` calcula sem gravar; `mode: "propose"` grava a
 * proposta PENDING_APPROVAL (não altera nenhuma fatura). Valores sempre
 * recalculados no servidor; chave de agente é recusada por requireFinance.
 */
export async function POST(req: NextRequest) {
  try {
    const access = await requireFinance("write");
    const body = await req.json();
    const scope = { tenantId: access.tenantId, space: access.space.id };
    if (body?.mode === "preview") {
      const input = previewSchema.parse(body);
      return NextResponse.json(await previewConsolidation(scope, input));
    }
    const input = proposeSchema.parse(body);
    const consolidation = await proposeConsolidation(
      scope,
      { id: access.user.id, name: access.user.name },
      input,
    );
    return NextResponse.json({ consolidation }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
