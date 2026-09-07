"use client";

import { useState } from "react";
import Link from "next/link";
import type {
  ClientInvoiceSummaryDTO,
  PaginatedResult,
} from "@/lib/clientes/comercial.types";
import { INVOICE_STATUS_LABELS } from "@/lib/financeiro/types";
import { brl } from "@/lib/financeiro/format";
import { useComercialSection } from "./useComercialSection";
import { Pager } from "./Pager";

function isOverdue(invoice: ClientInvoiceSummaryDTO): boolean {
  return invoice.status === "PENDING" && new Date(invoice.dueDate) < new Date();
}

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
    return (
      <p className="text-sm text-navy-100/40">
        Nenhuma fatura registrada para este cliente.
      </p>
    );
  }

  return (
    <div>
      <div className="divide-y divide-white/5 rounded-xl border border-white/10 bg-white/5">
        {data.items.map((invoice) => (
          <div
            key={invoice.id}
            className="flex items-center justify-between gap-4 p-4"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-white">
                {isOverdue(invoice)
                  ? "Vencida"
                  : INVOICE_STATUS_LABELS[invoice.status]}
              </p>
              <p className="text-xs text-navy-100/50">
                Vence em {new Date(invoice.dueDate).toLocaleDateString("pt-BR")}
                {invoice.paidAt
                  ? ` · pago em ${new Date(invoice.paidAt).toLocaleDateString("pt-BR")}`
                  : ""}
              </p>
            </div>
            <p
              className={`shrink-0 text-sm font-medium ${isOverdue(invoice) ? "text-red-300" : "text-white"}`}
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
