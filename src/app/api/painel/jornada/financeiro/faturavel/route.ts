import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  resolveBillableRate,
  setBillableRate,
} from "@backend/lib/jornada/finance/repository";
import { setBillableRateSchema } from "@backend/lib/jornada/finance/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/jornada/financeiro/faturavel — valor/hora PADRÃO do espaço
 * ativo (escopo SPACE) vigente agora, para exibir em Configurações.
 * `rate: null` = nunca configurado, que é DIFERENTE de zero: quem consome
 * precisa recusar a operação e pedir configuração, nunca faturar R$ 0.
 *
 * Só o escopo SPACE: taxa de Task/Contract/Client/User é decisão de outra
 * tela e não deve vazar por aqui.
 */
export async function GET() {
  try {
    await requireAdmin();
    const space = await getActiveSpaceId();
    const resolved = await resolveBillableRate({ space, at: new Date() });
    const rate =
      resolved && resolved.resolvedScope === "SPACE" ? resolved.rate : null;
    return NextResponse.json({ rate });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * POST /api/painel/jornada/financeiro/faturavel — define o valor
 * faturável/hora vigente de um escopo (Task, Contract, Client, User+Space ou
 * o próprio Space). Admin apenas. O Zod (setBillableRateSchema) já exige
 * server-side que exatamente o campo do escopo escolhido esteja presente —
 * e, em SPACE, que nenhum deles venha.
 */
export async function POST(req: NextRequest) {
  try {
    const me = await requireAdmin();
    const body = await req.json();
    const parsed = setBillableRateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const space = await getActiveSpaceId();
    const rate = await setBillableRate({ ...parsed.data, space }, me.id);
    return NextResponse.json({ rate });
  } catch (error) {
    return handleApiError(error);
  }
}
