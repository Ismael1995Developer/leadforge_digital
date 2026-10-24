import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listTaskTags,
  createTaskTag,
} from "@backend/lib/tarefas/tags/repository";
import { createTaskTagSchema } from "@backend/lib/tarefas/tags/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/tarefas/tags — catálogo de etiquetas do espaço ativo. */
export async function GET() {
  try {
    await requireAuth();
    const tags = await listTaskTags();
    return NextResponse.json({ tags });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/tarefas/tags — cria uma etiqueta nova (idempotente por nome). */
export async function POST(req: NextRequest) {
  try {
    await requireAuth();
    const body = await req.json().catch(() => ({}));
    const parsed = createTaskTagSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const tag = await createTaskTag(parsed.data);
    return NextResponse.json({ tag }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
