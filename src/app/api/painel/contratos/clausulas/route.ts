import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { listClauses, createClause } from "@/lib/contratos/clause-repository";
import { createClauseSchema } from "@/lib/contratos/clause-validation";
import { requireTenantAdmin } from "@/lib/tenant/ownership";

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
