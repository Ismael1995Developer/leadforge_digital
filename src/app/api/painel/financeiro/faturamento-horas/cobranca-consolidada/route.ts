import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireFinance } from "@/lib/financeiro/authz";
import {
  actorOf,
  hourlyBillingScope,
  invoiceBillingRuns,
} from "@/lib/faturamento-horas/repository";
import { invoiceBillingRunsSchema } from "@/lib/faturamento-horas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST — UMA conta a receber para várias competências (fechamentos
 * FINALIZED do mesmo cliente). Não envia e-mail nem cria link: isso continua
 * em Cobranças. Valores são sempre os congelados nos fechamentos; nada de
 * valor vem do corpo. Chave de agente é recusada por `requireFinance`.
 */
export async function POST(req: NextRequest) {
  try {
    const access = await requireFinance("write");
    const input = invoiceBillingRunsSchema.parse(await req.json());
    const result = await invoiceBillingRuns(
      hourlyBillingScope(access),
      input.runIds,
      actorOf(access),
      { dueDate: input.dueDate },
    );
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
