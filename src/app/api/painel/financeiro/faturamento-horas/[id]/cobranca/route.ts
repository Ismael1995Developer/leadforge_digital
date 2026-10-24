import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireFinance } from "@backend/lib/financeiro/authz";
import {
  actorOf,
  hourlyBillingScope,
  invoiceBillingRun,
} from "@backend/lib/faturamento-horas/repository";
import { invoiceBillingRunSchema } from "@backend/lib/faturamento-horas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * POST — gera a conta a receber de um fechamento FINALIZED. Não envia e-mail
 * nem cria link de pagamento: isso continua em Cobranças.
 */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("write");
    const { id } = await params;
    const input = invoiceBillingRunSchema.parse(await req.json());
    const run = await invoiceBillingRun(
      hourlyBillingScope(access),
      id,
      actorOf(access),
      input,
    );
    return NextResponse.json({ run });
  } catch (error) {
    return handleApiError(error);
  }
}
