import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listClauses,
  createClause,
} from "@backend/lib/contratos/clause-repository";
import { createClauseSchema } from "@backend/lib/contratos/clause-validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAuth();
    const clauses = await listClauses();
    return NextResponse.json({ clauses });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireTenantAdmin();
    const body = await req.json();
    const parsed = createClauseSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const clause = await createClause(parsed.data);
    return NextResponse.json({ clause }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
