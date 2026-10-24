/**
 * GET  /api/painel/planejamentos/templates — modelos do espaço ativo.
 * POST /api/painel/planejamentos/templates — cria um modelo.
 *
 * Modelo pertence a tenant + espaço (nunca global entre clientes) e só serve
 * para CRIAR projeto. Admin: quem cria projeto e quem mantém os modelos.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  createProjectTemplate,
  listProjectTemplates,
  projectTemplateLimits,
} from "@backend/lib/planejamentos/templates-repository";
import { projectTemplateSchema } from "@backend/lib/planejamentos/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireTenantAdmin();
    const onlyActive = req.nextUrl.searchParams.get("ativos") === "1";
    const templates = await listProjectTemplates({ onlyActive });
    const limits = await projectTemplateLimits();
    return NextResponse.json({ templates, ...limits });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const access = await requireTenantAdmin();
    const body = await req.json().catch(() => ({}));
    const parsed = projectTemplateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message ?? "Dados inválidos.",
          issues: parsed.error.issues,
        },
        { status: 400 },
      );
    }
    const template = await createProjectTemplate(parsed.data, access.user.id);
    return NextResponse.json({ template }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
