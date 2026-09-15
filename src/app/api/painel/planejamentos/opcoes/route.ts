/**
 * GET /api/painel/planejamentos/opcoes — presets e limites do formulário
 * "Novo projeto" (horas de planejamento e reserva do Beta), sempre da
 * configuração do espaço. Admin: quem cria projeto.
 */

import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { getProjectCreateOptions } from "@/lib/planejamentos/workspace-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    const options = await getProjectCreateOptions();
    return NextResponse.json({ options });
  } catch (error) {
    return handleApiError(error);
  }
}
