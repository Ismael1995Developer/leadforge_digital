import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { markPaid } from "@backend/lib/financeiro/repository";
import { requireFinance, financeScope } from "@backend/lib/financeiro/authz";
import { payInvoiceSchema } from "@backend/lib/financeiro/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/painel/financeiro/[id]/pagar — registra um pagamento.
 *
 * Corpo opcional `{ paidAt, paidAmount, paymentMethod }` (diálogo "Pago"):
 * `paidAmount` é o valor DESTE pagamento; menor que o saldo deixa o
 * lançamento "Pendente · Parcial". Sem corpo, quita o saldo com data de
 * agora — o comportamento anterior, para quem já chamava assim.
 */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    // PR9B: access.user.id é o ator persistido na trilha (invoice.paid_manually) —
    // sempre resolvido da sessão aqui, nunca aceito do corpo da requisição.
    // Aceita a chave de agente com concessão de escrita no espaço.
    const access = await requireFinance("write", { apiKey: true });
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = payInvoiceSchema.safeParse(body ?? {});
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const invoice = await markPaid(id, financeScope(access), access.user.id, {
      payment: parsed.data,
      actorName: access.user.name,
    });
    return NextResponse.json({ invoice });
  } catch (error) {
    return handleApiError(error);
  }
}
