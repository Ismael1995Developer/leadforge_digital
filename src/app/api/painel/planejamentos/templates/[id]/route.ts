/**
 * GET/PUT/DELETE /api/painel/planejamentos/templates/:id.
 *
 * PUT substitui os itens do modelo (a lista que chega É a lista). Projeto já
 * criado NÃO muda: ele copiou as tarefas na criação. DELETE é soft — o
 * histórico de quem usou o modelo continua de pé. Admin, espaço ativo.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError, NotFoundError } from "@/lib/api";
import {
  deleteProjectTemplate,
  getProjectTemplate,
  updateProjectTemplate,
} from "@/lib/planejamentos/templates-repository";
import { projectTemplateSchema } from "@/lib/planejamentos/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAdmin();
    const { id } = await params;
    const template = await getProjectTemplate(id);
    if (!template) throw new NotFoundError("Modelo não encontrado.");
    return NextResponse.json({ template });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const me = await requireAdmin();
    const { id } = await params;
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
    const template = await updateProjectTemplate(id, parsed.data, me.id);
    return NextResponse.json({ template });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const me = await requireAdmin();
    const { id } = await params;
    await deleteProjectTemplate(id, me.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
