/**
 * GET/PUT/DELETE /api/painel/planejamentos/templates/:id.
 *
 * PUT substitui os itens do modelo (a lista que chega É a lista). Projeto já
 * criado NÃO muda: ele copiou as tarefas na criação. DELETE é soft — o
 * histórico de quem usou o modelo continua de pé. Admin, espaço ativo.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import {
  deleteProjectTemplate,
  getProjectTemplate,
  updateProjectTemplate,
} from "@backend/lib/planejamentos/templates-repository";
import { projectTemplateSchema } from "@backend/lib/planejamentos/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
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
    const access = await requireTenantAdmin();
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
    const template = await updateProjectTemplate(
      id,
      parsed.data,
      access.user.id,
    );
    return NextResponse.json({ template });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const access = await requireTenantAdmin();
    const { id } = await params;
    await deleteProjectTemplate(id, access.user.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
