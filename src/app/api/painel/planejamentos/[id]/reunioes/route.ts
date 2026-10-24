/**
 * /api/painel/planejamentos/:id/reunioes — reuniões do projeto.
 *
 * GET  Reuniões do espaço ainda sem projeto (candidatas a vínculo).
 * POST Vincula uma reunião EXISTENTE ao projeto: `{ meetingId }`.
 *
 * Admin (GET e POST): vincular muda a estrutura e o histórico do projeto —
 * a mesma régua de criar projeto e avançar etapa. O modelo atual só tem admin
 * × colaborador, e nada nele pede que colaborador edite a estrutura do
 * projeto; ver as reuniões continua aberto a quem vê o detalhe. Projeto e
 * reunião são revalidados no tenant/espaço do contexto; a criação de projeto
 * a partir de reunião segue no encerramento da reunião, sem mudança.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { linkMeetingSchema } from "@backend/lib/planejamentos/validation";
import {
  linkMeetingToProject,
  listLinkableMeetings,
} from "@backend/lib/planejamentos/workspace-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAdmin();
    const { id } = await params;
    const meetings = await listLinkableMeetings(id);
    return NextResponse.json({ meetings });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const me = await requireAdmin();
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
