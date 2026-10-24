import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listCombos, createCombo } from "@backend/lib/comercial/repository";
import { createComboSchema } from "@backend/lib/comercial/validation";
import type { ComboStatus } from "@backend/lib/comercial/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID_STATUS: ComboStatus[] = ["ACTIVE", "ANALYSIS", "ARCHIVED"];

/** GET /api/painel/combos — lista de combos do espaço (com serviços vinculados). */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim() || undefined;
    const statusParam = searchParams.get("status");
    const status = VALID_STATUS.includes(statusParam as ComboStatus)
      ? (statusParam as ComboStatus)
      : undefined;

    const combos = await listCombos({ q, status });
    return NextResponse.json({ combos });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/combos — cria um combo. */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();
    const parsed = createComboSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const combo = await createCombo(parsed.data, user.id);
    return NextResponse.json({ combo }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
