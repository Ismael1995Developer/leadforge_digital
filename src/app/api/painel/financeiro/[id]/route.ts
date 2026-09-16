import { NextRequest, NextResponse } from "next/server";
import { handleApiError, NotFoundError } from "@/lib/api";
import {
  getInvoice,
  updateInvoice,
  softDeleteInvoice,
} from "@/lib/financeiro/repository";
import { updateInvoiceSchema } from "@/lib/financeiro/validation";
import { requireFinance, financeScope } from "@/lib/financeiro/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("read");
    const { id } = await params;
    const invoice = await getInvoice(id, financeScope(access));
    if (!invoice) throw new NotFoundError("Lançamento não encontrado");
    return NextResponse.json({ invoice });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("write");
    const { id } = await params;
    const body = await req.json();
    const parsed = updateInvoiceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const invoice = await updateInvoice(id, parsed.data, financeScope(access));
    return NextResponse.json({ invoice });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("write");
    const { id } = await params;
    await softDeleteInvoice(id, financeScope(access));
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
