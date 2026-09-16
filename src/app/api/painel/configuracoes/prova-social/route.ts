import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import {
  getProvaSocialStats,
  updateProvaSocialStats,
} from "@/lib/provaSocial/repository";
import { updateProvaSocialStatsSchema } from "@/lib/provaSocial/validation";
import { requireTenantAdmin } from "@/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/configuracoes/prova-social — indicadores da LP pública (admin). */
export async function GET() {
  try {
    await requireTenantAdmin();
    const stats = await getProvaSocialStats();
    return NextResponse.json({ stats });
  } catch (error) {
    return handleApiError(error);
  }
}

/** PATCH /api/painel/configuracoes/prova-social — atualiza os indicadores (admin). */
export async function PATCH(req: NextRequest) {
  try {
    await requireTenantAdmin();
    const body = await req.json();
    const parsed = updateProvaSocialStatsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const stats = await updateProvaSocialStats(parsed.data);
    return NextResponse.json({ stats });
  } catch (error) {
    return handleApiError(error);
  }
}
