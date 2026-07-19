/**
 * GET/POST /api/painel/precifica/complexidade — perfis de complexidade com
 * multiplicador (Fase 2, §10.3). Admin-only. Ver lib/precifica/catalogo.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import {
  listComplexityProfiles,
  createComplexityProfile,
  complexityProfileSchema,
} from "@/lib/precifica/catalogo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    const profiles = await listComplexityProfiles();
    return NextResponse.json({ profiles });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
    const body = await req.json();
    const parsed = complexityProfileSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const profile = await createComplexityProfile(parsed.data);
    return NextResponse.json({ profile }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
