"use client";

import { useState } from "react";
import Link from "next/link";
import type {
  ClientInvoiceSummaryDTO,
  PaginatedResult,
} from "@backend/lib/clientes/comercial.types";
import { INVOICE_STATUS_LABELS } from "@backend/lib/financeiro/types";
import { brl, fmtDate } from "@backend/lib/financeiro/format";
import { useComercialSection } from "./useComercialSection";
import { Pager } from "./Pager";
import { ClientRecorrenciaCard } from "./ClientRecorrenciaCard";

export function ClientFinanceiroSection({ clientId }: { clientId: string }) {
  const [page, setPage] = useState(1);
  const { data, loading, error } = useComercialSection<
    PaginatedResult<ClientInvoiceSummaryDTO>
  >(clientId, "invoices", page);

  if (loading && !data) {
    return <p className="text-sm text-navy-100/40">Carregando faturas...</p>;
  }
  if (error) return <p className="text-sm text-red-400">{error}</p>;
  if (!data) return null;

  if (data.items.length === 0) {
    // Sem faturas é justamente o caso "plano pontual" / "recorrência ainda
    // não iniciada": o card explica o porquê em vez de sumir.
    return (
      <div>
        <ClientRecorrenciaCard clientId={clientId} />
        <p className="text-sm text-navy-100/40">
          Nenhuma fatura registrada para este cliente.
        </p>
      </div>
    );
  }

  return (
    <div>
      <ClientRecorrenciaCard clientId={clientId} />
      <div className="divide-y divide-white/5 rounded-xl border border-white/10 bg-white/5">
        {data.items.map((invoice) => (
          <div
            key={invoice.id}
            className="flex items-center justify-between gap-4 p-4"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-white">
                {/* PR13 (correção pós-#296, item 2): `overdue` já vem
                    calculado do servidor — nunca recalcular pelo relógio/
                    fuso do browser aqui. */}
                {invoice.overdue
                  ? "Vencida"
                  : INVOICE_STATUS_LABELS[invoice.status]}
              </p>
              <p className="text-xs text-navy-100/50">
                {/* dueDate é date-only (meia-noite UTC) — `fmtDate` formata
                    em UTC, nunca no fuso local (correção pós-#296, item 3). */}
                Vence em {fmtDate(invoice.dueDate)}
                {invoice.paidAt
                  ? ` · pago em ${new Date(invoice.paidAt).toLocaleDateString("pt-BR")}`
                  : ""}
              </p>
            </div>
            <p
              className={`shrink-0 text-sm font-medium ${invoice.overdue ? "text-red-300" : "text-white"}`}
            >
              {brl.format(invoice.amount)}
            </p>
          </div>
        ))}
      </div>
      <Pager
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onChange={setPage}
      />
      <Link
        href="/dashboard/financeiro"
        className="mt-3 inline-block text-xs text-navy-100/40 hover:text-white hover:underline"
      >
        Abrir no Financeiro →
      </Link>
    </div>
  );
}
