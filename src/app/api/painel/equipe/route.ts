import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { listTeam } from "@/lib/usuarios/repository";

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
