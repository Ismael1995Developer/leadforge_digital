import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import {
  generatePartnerPayouts,
  type PayoutBase,
} from "@/lib/vinculos/repository";
import {
  getRealizedProfit,
  getDistributableProfit,
  getCashBalance,
} from "@/lib/financeiro/repository";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { requireFinance } from "@/lib/financeiro/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Mês/ano ANTERIOR ao atual (o lucro do mês só fecha depois do mês). */
function prevMonth(): { year: number; month: number } {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

/**
 * GET /api/painel/financeiro/distribuicao-lucro — resumo pro modal de
 * distribuição: lucro do mês anterior, lucro acumulado disponível, saldo de
 * caixa e a lista de sócios (nome + %).
 */
export async function GET() {
  try {
    // O guard já resolveu e conferiu o tenant: reaproveitar evita repetir a
    // resolução (duas consultas) uma vez por indicador.
    const access = await requireFinance("sensitive");
    const tenantId = access.tenantId;
    const space = await getActiveSpaceId();
    const { year, month } = prevMonth();

    const [lucroMes, lucroAcumulado, saldoCaixa, roles] = await Promise.all([
      getRealizedProfit({ space, month, year, tenantId }),
      getDistributableProfit(space, tenantId),
      getCashBalance(space, tenantId),
      prisma.userSpaceRole.findMany({
        where: { space, tipo: "SOCIO" },
        include: { user: { select: { name: true } } },
      }),
    ]);

    const socios = roles
      .map((r) => ({
        nome: r.user?.name ?? "Sócio",
        percent: r.profitSharePercent ? Number(r.profitSharePercent) : 0,
      }))
      .filter((s) => s.percent > 0);

    return NextResponse.json({
      lucroMes,
      lucroAcumulado,
      saldoCaixa,
      socios,
      year,
      month,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

const postSchema = z.object({
  base: z.enum(["month", "accumulated"]).default("month"),
});

/**
 * POST /api/painel/financeiro/distribuicao-lucro — lança a distribuição de
 * lucro pros sócios do espaço ativo. `base: "month"` usa o lucro do mês
 * anterior; `base: "accumulated"` usa o lucro acumulado disponível (fundo de
 * caixa). Este botão roda manualmente antes de configurar o agendador externo.
 */
export async function POST(req: NextRequest) {
  try {
    const { tenantId } = await requireFinance("sensitive");
    const space = await getActiveSpaceId();
    const body = await req.json().catch(() => ({}));
    const { base } = postSchema.parse(body);

    const payoutBase: PayoutBase =
      base === "accumulated"
        ? { mode: "accumulated" }
        : { mode: "month", ...prevMonth() };

    const created = await generatePartnerPayouts(space, payoutBase, tenantId);
    return NextResponse.json({ created, base });
  } catch (error) {
    return handleApiError(error);
  }
}
