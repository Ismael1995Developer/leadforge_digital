import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { markPaid } from "@/lib/financeiro/repository";
import { requireFinance, financeScope } from "@/lib/financeiro/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST /api/painel/financeiro/[id]/pagar — marca o lançamento como pago. */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    // PR9B: access.user.id é o ator persistido na trilha (invoice.paid_manually) —
    // sempre resolvido da sessão aqui, nunca aceito do corpo da requisição.
    const access = await requireFinance("write");
    const { id } = await params;
    const invoice = await markPaid(id, financeScope(access), access.user.id);
    return NextResponse.json({ invoice });
  } catch (error) {
    return handleApiError(error);
  }
}
