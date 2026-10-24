import { NextRequest, NextResponse } from "next/server";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import {
  getInvoice,
  updateInvoice,
  softDeleteInvoice,
} from "@backend/lib/financeiro/repository";
import { updateInvoiceSchema } from "@backend/lib/financeiro/validation";
import {
  requireFinance,
  financeScope,
  assertCanDeleteInvoice,
} from "@backend/lib/financeiro/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("read", { apiKey: true });
    const { id } = await params;
    const invoice = await getInvoice(id, financeScope(access));
    if (!invoice) throw new NotFoundError("Lançamento não encontrado");
    return NextResponse.json({ invoice });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * PATCH /api/painel/financeiro/[id] — edita o lançamento.
 *
 * Cancelar: `{ canceled: true, cancelReason }` (contrato do painel da
 * Karine; `cancel: true` também é aceito). Motivo obrigatório; valores e
 * datas de pagamento ficam como estão, e grava quem cancelou e quando.
 * Cancelado não reabre. Aceita a chave de agente com concessão de escrita no
 * espaço.
 */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("write", { apiKey: true });
    const { id } = await params;
    const body = await req.json();
    const parsed = updateInvoiceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const invoice = await updateInvoice(id, parsed.data, financeScope(access), {
      id: access.user.id,
      name: access.user.name,
    });
    return NextResponse.json({ invoice });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * DELETE /api/painel/financeiro/[id] — exclusão LÓGICA, só para lançamento
 * duplicado: dono, Master ou administrador logado, nunca chave de agente.
 * Fica na trilha (`INVOICE_DELETED`). Desde 2026-10-09 a tela volta a
 * oferecer "Excluir", só a quem pode (`canDelete` na listagem): o
 * lançamento some da lista e dos indicadores. Cancelar com motivo continua
 * sendo o caminho para o que aconteceu e não vai acontecer mais.
 */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("write");
    assertCanDeleteInvoice(access);
    const { id } = await params;
    await softDeleteInvoice(id, financeScope(access), {
      id: access.user.id,
      name: access.user.name,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
