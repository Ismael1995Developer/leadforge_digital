import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listChecklistTemplates,
  createChecklistTemplate,
} from "@backend/lib/checklist-templates/repository";
import { checklistTemplateSchema } from "@backend/lib/checklist-templates/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/checklist-templates — built-in + customizados do espaço.
 * `?all=1` inclui os desativados (área de gerenciamento).
 */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const includeInactive = req.nextUrl.searchParams.get("all") === "1";
    const templates = await listChecklistTemplates({ includeInactive });
    return NextResponse.json({ templates });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/checklist-templates — cria um modelo customizado. */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json().catch(() => ({}));
    const parsed = checklistTemplateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const template = await createChecklistTemplate(parsed.data, user.id);
    return NextResponse.json({ template }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
