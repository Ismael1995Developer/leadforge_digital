/**
 * /api/painel/planejamentos/:id/reunioes — reuniões do projeto.
 *
 * GET  Reuniões do espaço ainda sem projeto (candidatas a vínculo).
 * POST Vincula uma reunião EXISTENTE ao projeto: `{ meetingId }`.
 *
 * Autenticado: reunião não decide cobrança nem etapa, e é o mesmo acesso de
 * quem conduz reuniões no espaço. Projeto e reunião são revalidados no
 * tenant/espaço do contexto; a criação de projeto a partir de reunião segue
 * no encerramento da reunião, sem mudança.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { linkMeetingSchema } from "@/lib/planejamentos/validation";
import {
  linkMeetingToProject,
  listLinkableMeetings,
} from "@/lib/planejamentos/workspace-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const meetings = await listLinkableMeetings(id);
    return NextResponse.json({ meetings });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const me = await requireAuth();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = linkMeetingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const result = await linkMeetingToProject(id, parsed.data.meetingId, me.id);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
