/**
 * GET/POST /api/painel/precifica/categorias-despesa — categorias de despesa
 * (10 predefinidas + customizadas). Admin-only. Ver lib/precifica.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import {
  listExpenseCategories,
  createExpenseCategory,
} from "@/lib/precifica/repository";
import { expenseCategorySchema } from "@/lib/precifica/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    const categories = await listExpenseCategories();
    return NextResponse.json({ categories });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
    const body = await req.json();
    const parsed = expenseCategorySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const category = await createExpenseCategory(parsed.data);
    return NextResponse.json({ category }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
