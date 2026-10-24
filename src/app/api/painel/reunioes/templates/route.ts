import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listTemplates,
  createTemplate,
} from "@backend/lib/reunioes/repository";
import { templateSchema } from "@backend/lib/reunioes/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/reunioes/templates — built-in + customizados do espaço. */
export async function GET() {
  try {
    await requireAuth();
    const templates = await listTemplates();
    return NextResponse.json({ templates });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/reunioes/templates — cria um template customizado. */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json().catch(() => ({}));
    const parsed = templateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const template = await createTemplate(parsed.data, user.id);
    return NextResponse.json({ template }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
