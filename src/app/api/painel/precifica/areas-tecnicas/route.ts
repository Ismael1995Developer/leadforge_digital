/**
 * GET/POST /api/painel/precifica/areas-tecnicas — áreas técnicas com fator de
 * especialização. Admin-only. Ver lib/precifica.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import {
  listTechnicalAreas,
  createTechnicalArea,
} from "@/lib/precifica/repository";
import { createTechnicalAreaSchema } from "@/lib/precifica/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    const areas = await listTechnicalAreas();
    return NextResponse.json({ areas });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
    const body = await req.json();
    const parsed = createTechnicalAreaSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const area = await createTechnicalArea(parsed.data);
    return NextResponse.json({ area }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
