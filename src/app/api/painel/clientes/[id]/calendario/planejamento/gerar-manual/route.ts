/**
 * POST /api/painel/clientes/[id]/calendario/planejamento/gerar-manual —
 * monta o planejamento por regras determinísticas (sem IA). NUNCA chama
 * `aiConfigured()`/`ai.ts` nem provedor externo — cálculo 100% local e
 * síncrono. Devolve `{ result: { ok:true, ... } | { ok:false, conflict } }`:
 * um "não deu pra cumprir as regras" é um resultado válido, não um erro HTTP
 * — o cliente decide relaxar alguma regra e tentar de novo, ou cancelar.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getClient } from "@backend/lib/clientes/repository";
import { buildManualPlan } from "@backend/lib/planejamento-editorial/manual-engine";
import { manualWizardAnswersSchema } from "@backend/lib/planejamento-editorial/manual-validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;

    const parsed = manualWizardAnswersSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const client = await getClient(id);
    if (!client) throw new NotFoundError("Cliente não encontrado");

    // Puro, síncrono, local — nenhuma chamada de rede nem de IA acontece aqui.
    const result = buildManualPlan(parsed.data);

    return NextResponse.json({ result });
  } catch (error) {
    return handleApiError(error);
  }
}
