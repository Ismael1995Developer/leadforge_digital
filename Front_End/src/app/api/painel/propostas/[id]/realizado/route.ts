/**
 * POST /api/painel/propostas/[id]/realizado — lança horas/custos realizados da
 * proposta (Fase 5, rentabilidade real). requireAuth. Ver lib/propostas.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { z } from "zod";
import { updateProposalActuals } from "@backend/lib/propostas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const optNum = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number().nonnegative().nullable().optional());

const bodySchema = z.object({
  realizedHours: optNum,
  realizedCost: optNum,
});

export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json();
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const proposal = await updateProposalActuals(id, parsed.data);
    return NextResponse.json({ proposal });
  } catch (error) {
    return handleApiError(error);
  }
}
