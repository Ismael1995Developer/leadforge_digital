import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { generatePartnerPayouts } from "@/lib/vinculos/repository";
import { getActiveSpaceId } from "@/lib/spaces/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/painel/financeiro/distribuicao-lucro
 * Calcula o lucro realizado do MÊS ANTERIOR do espaço ativo e lança a
 * distribuição pra cada vínculo Sócio, proporcional ao percentual de cada
 * um. Idempotente no mês (mesma lógica do cron /api/cron/distribuicao-socios
 * — este botão só permite rodar manualmente antes de configurar o
 * agendador externo).
 */
export async function POST() {
  try {
    await requireAuth();
    const space = await getActiveSpaceId();

    const now = new Date();
    const prevMonthDate = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
    );
    const year = prevMonthDate.getUTCFullYear();
    const month = prevMonthDate.getUTCMonth() + 1;

    const created = await generatePartnerPayouts(space, year, month);
    return NextResponse.json({ created, year, month });
  } catch (error) {
    return handleApiError(error);
  }
}
