import { NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listTeam } from "@backend/lib/usuarios/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/equipe — lista enxuta (id + nome) dos colaboradores ativos.
 * Disponível a qualquer usuário autenticado (para vincular responsável a tarefa);
 * não expõe e-mail, papel ou senha (use /usuarios, admin, para gestão).
 */
export async function GET() {
  try {
    await requireAuth();
    const team = await listTeam();
    return NextResponse.json({ team });
  } catch (error) {
    return handleApiError(error);
  }
}
