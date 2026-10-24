/**
 * GET/POST /api/painel/precifica/sla — perfis de SLA com adicional editável
 * (Fase 2, §12). Admin-only. Ver lib/precifica/catalogo.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  listSlaProfiles,
  createSlaProfile,
  slaProfileSchema,
} from "@backend/lib/precifica/catalogo";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireTenantAdmin();
    const profiles = await listSlaProfiles();
    return NextResponse.json({ profiles });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireTenantAdmin();
    const body = await req.json();
    const parsed = slaProfileSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const profile = await createSlaProfile(parsed.data);
    return NextResponse.json({ profile }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
