/**
 * GET/POST /api/painel/precifica/despesas — despesas operacionais. Admin-only.
 * Filtros: ?categoryId, ?kind. Ver lib/precifica.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { listExpenses, createExpense } from "@/lib/precifica/repository";
import { createExpenseSchema } from "@/lib/precifica/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
    const { searchParams } = new URL(req.url);
    const categoryId = searchParams.get("categoryId")?.trim() || undefined;
    const kind = searchParams.get("kind")?.trim() || undefined;
    const expenses = await listExpenses({ categoryId, kind });
    return NextResponse.json({ expenses });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAdmin();
    const body = await req.json();
    const parsed = createExpenseSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const expense = await createExpense(parsed.data, user.id);
    return NextResponse.json({ expense }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
