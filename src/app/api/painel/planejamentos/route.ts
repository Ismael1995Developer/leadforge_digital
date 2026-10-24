/**
 * /api/painel/planejamentos — área Projetos (MyFamily Fase C2).
 *
 * GET  ?filtro=ALL|PLANNING|DEVELOPMENT|QA|BETA|WARRANTY|COMPLETED
 *      Listagem com cards e contagem por filtro. Autenticado: a área segue a
 *      visibilidade do espaço (`showProjectWorkspace`).
 * POST Novo projeto (manual ou a partir de chamado). Admin: a criação define
 *      horas de planejamento e a reserva de correção gratuita do Beta.
 *
 * Tenant e espaço vêm da sessão; etapas, snapshots e origem são decididos no
 * service — o corpo só carrega intenção.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  createProjectWorkspaceSchema,
  projectListQuerySchema,
} from "@backend/lib/planejamentos/validation";
import {
  createProjectFromWorkspace,
  listProjectWorkspace,
} from "@backend/lib/planejamentos/workspace-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const parsed = projectListQuerySchema.safeParse(
      Object.fromEntries(new URL(req.url).searchParams),
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Filtro inválido.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const list = await listProjectWorkspace(parsed.data.filtro);
    return NextResponse.json(list);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const me = await requireAdmin();
    const body = await req.json().catch(() => ({}));
    const parsed = createProjectWorkspaceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const plan = await createProjectFromWorkspace(parsed.data, me.id);
    return NextResponse.json({ plan }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
