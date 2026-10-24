import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import {
  getProject,
  updateProject,
  softDeleteProject,
} from "@backend/lib/projetos/repository";
import { updateProjectSchema } from "@backend/lib/projetos/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/painel/projetos/[id] — detalhe do projeto. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const project = await getProject(id);
    if (!project) throw new NotFoundError("Projeto não encontrado");
    return NextResponse.json({ project });
  } catch (error) {
    return handleApiError(error);
  }
}

/** PATCH /api/painel/projetos/[id] — atualiza o projeto. */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json();

    const parsed = updateProjectSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const project = await updateProject(id, parsed.data);
    return NextResponse.json({ project });
  } catch (error) {
    return handleApiError(error);
  }
}

/** DELETE /api/painel/projetos/[id] — soft delete. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    await softDeleteProject(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
