import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  listInvoices,
  createInvoice,
  getFinanceStats,
  recordInvoiceCreated,
} from "@backend/lib/financeiro/repository";
import { createInvoiceSchema } from "@backend/lib/financeiro/validation";
import { assertClientNotBlocked } from "@backend/lib/clientes/blocking";
import type { InvoiceType, InvoiceStatus } from "@backend/lib/financeiro/types";
import {
  requireFinance,
  financeScope,
  canDeleteInvoice,
} from "@backend/lib/financeiro/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Criar uma cobrança recorrente pode materializar várias ocorrências até o
// fim do ano numa só chamada (ver createInvoice/materializeThroughYearEnd).
export const maxDuration = 60;

const TYPES: InvoiceType[] = ["RECEIVABLE", "PAYABLE"];
const STATUSES: InvoiceStatus[] = ["PENDING", "PAID", "CANCELLED"];

// Lançamentos aceitam a chave de agente (com concessão no espaço): ler,
// criar e — em `[id]` e `[id]/pagar` — editar, cancelar e pagar. Ver
// `docs/agentes-ia-api.md`.
export async function GET(req: NextRequest) {
  try {
    const access = await requireFinance("read", { apiKey: true });
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim() || undefined;
    const typeParam = searchParams.get("type");
    const type = TYPES.includes(typeParam as InvoiceType)
      ? (typeParam as InvoiceType)
      : undefined;
    const statusParam = searchParams.get("status");
    const status = STATUSES.includes(statusParam as InvoiceStatus)
      ? (statusParam as InvoiceStatus)
      : undefined;
    const overdueOnly = searchParams.get("overdue") === "1";
    const category = searchParams.get("category")?.trim() || undefined;
    const monthParam = searchParams.get("month");
    const month =
      monthParam && /^(0[1-9]|1[0-2])$/.test(monthParam)
        ? monthParam
        : undefined;
    const yearParam = searchParams.get("year");
    const year = yearParam && /^\d{4}$/.test(yearParam) ? yearParam : undefined;

    const escopo = financeScope(access);
    const [invoices, stats] = await Promise.all([
      listInvoices({ q, type, status, category, overdueOnly }, escopo),
      getFinanceStats({ category, month, year }, escopo),
    ]);
    // `canDelete` só decide se a tela mostra "Excluir"; quem barra é o
    // DELETE (`assertCanDeleteInvoice`).
    return NextResponse.json({
      invoices,
      stats,
      canDelete: canDeleteInvoice(access),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const access = await requireFinance("write", { apiKey: true });
    const body = await req.json();
    const parsed = createInvoiceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    // Bloqueia lançar nova cobrança a receber pra cliente inadimplente.
    if (parsed.data.type !== "PAYABLE") {
      await assertClientNotBlocked(parsed.data.clientId ?? null);
    }
    const invoice = await createInvoice(
      parsed.data,
      access.user.id,
      undefined,
      access.tenantId,
    );
    // Lançamento feito pela tela ou pela chave entra na trilha em nome de
    // quem fez. As origens automáticas (proposta, contrato, recorrência)
    // chamam `createInvoice` direto e têm a própria trilha.
    await recordInvoiceCreated(invoice, {
      id: access.user.id,
      name: access.user.name,
    });
    return NextResponse.json({ invoice }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
