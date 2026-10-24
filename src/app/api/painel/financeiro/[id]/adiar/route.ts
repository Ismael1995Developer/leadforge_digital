import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { postponeInvoice } from "@backend/lib/financeiro/repository";
import { requireFinance, financeScope } from "@backend/lib/financeiro/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("write");
    const { id } = await params;
    const invoice = await postponeInvoice(id, financeScope(access));
    return NextResponse.json({ invoice });
  } catch (error) {
    return handleApiError(error);
  }
}
