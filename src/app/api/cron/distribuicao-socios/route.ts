/**
 * POST /api/cron/distribuicao-socios — distribui o lucro realizado do MÊS
 * ANTERIOR (o lucro só é conhecido depois que o mês fecha) entre os vínculos
 * Sócio de cada espaço, nos espaços com DISTRIBUIÇÃO habilitada (sem
 * cookie/sessão pra resolver "o espaço ativo", por isso itera SPACE_IDS
 * explicitamente). Protegido por segredo: exige o header `x-cron-secret`
 * igual a CRON_SECRET (mesmo padrão de /api/cron/financeiro-recorrentes).
 *
 * Sem CRON_SECRET configurado o endpoint fica desligado (503).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { generatePartnerPayouts } from "@backend/lib/vinculos/repository";
import { SPACE_IDS, getSpace } from "@backend/lib/spaces/config";
import { systemFinanceTenantId } from "@backend/lib/financeiro/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        {
          error:
            "Distribuição de lucro desativada: CRON_SECRET não configurado.",
        },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const now = new Date();
    const prevMonthDate = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
    );
    const year = prevMonthDate.getUTCFullYear();
    const month = prevMonthDate.getUTCMonth() + 1;

    let created = 0;
    for (const space of SPACE_IDS) {
      // A MESMA chave que exibe o botão "Distribuir lucro" no Financeiro.
      // Antes o gate era `showFinance`, que é disponibilidade de MÓDULO:
      // exibir o Financeiro num espaço novo já o inscrevia na distribuição
      // automática, criando faturas PAYABLE para qualquer vínculo Sócio de
      // lá. Tela e cron agora respondem à mesma decisão — e `particular`,
      // que nunca teve o que distribuir, sai do laço como a própria config
      // sempre documentou.
      if (!getSpace(space).showProfitDistribution) continue;
      created += await generatePartnerPayouts(
        space,
        { mode: "month", year, month },
        // Execução sem usuário: o tenant do sistema entra explicitamente,
        // em vez de vir de uma constante escondida no repositório.
        systemFinanceTenantId(),
      );
    }

    return NextResponse.json({ ok: true, created, year, month });
  } catch (error) {
    return handleApiError(error);
  }
}
