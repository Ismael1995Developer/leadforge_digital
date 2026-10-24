import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireFinance } from "@backend/lib/financeiro/authz";
import {
  actorOf,
  hourlyBillingScope,
} from "@backend/lib/faturamento-horas/repository";
import {
  listClientStatementSends,
  sendClientStatement,
} from "@backend/lib/faturamento-horas/statement-send";
import { sendStatementSchema } from "@backend/lib/faturamento-horas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET — destinatário atual (mascarado) e histórico de envios do relatório. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("read");
    const { id } = await params;
    const sends = await listClientStatementSends(
      hourlyBillingScope(access),
      id,
    );
    return NextResponse.json(sends);
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * POST — envia (ou agenda para o horário comercial) o relatório ao Client.
 * Não gera cobrança; repetir o mesmo `requestId` não duplica o envio.
 */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("write");
    const { id } = await params;
    const input = sendStatementSchema.parse(await req.json());
    const result = await sendClientStatement(
      hourlyBillingScope(access),
      id,
      actorOf(access),
      input,
    );
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
