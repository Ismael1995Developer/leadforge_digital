/**
 * GET/POST /api/painel/precifica/modelos-componente — biblioteca de modelos
 * de componente reutilizáveis (§6). Admin-only. Ver lib/precifica/catalogo.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  listComponentTemplates,
  createComponentTemplate,
  componentTemplateSchema,
} from "@backend/lib/precifica/catalogo";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireTenantAdmin();
    const templates = await listComponentTemplates();
    return NextResponse.json({ templates });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireTenantAdmin();
    const body = await req.json();
    const parsed = componentTemplateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const template = await createComponentTemplate(parsed.data);
    return NextResponse.json({ template }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
