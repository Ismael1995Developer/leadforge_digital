"use client";

import { useCallback, useEffect, useState } from "react";
import { Send, Link2, Lock } from "lucide-react";
import type { InvoiceDTO } from "@backend/lib/financeiro/types";
import { brl, fmtDate } from "@backend/lib/financeiro/format";
import { PanelSkeleton } from "@frontend/components/panel/shared/PanelSkeleton";
import { PeriodoFiltro } from "./PeriodoFiltro";

type ChargeStatus = {
  label: string;
  cls: string;
};

function chargeStatus(i: InvoiceDTO): ChargeStatus {
  if (i.status === "PAID")
    return { label: "Pago", cls: "bg-emerald-500/15 text-emerald-300" };
  if (i.status === "CANCELLED")
    return { label: "Cancelado", cls: "bg-white/10 text-navy-100/50" };
  if (i.chargeSentAt)
    return {
      label: `Cobrado em ${fmtDate(i.chargeSentAt)}`,
      cls: "bg-cyan-500/15 text-cyan-300",
    };
  if (i.overdue)
    return { label: "A cobrar (vencida)", cls: "bg-red-500/15 text-red-300" };
  return { label: "A vencer", cls: "bg-amber-500/15 text-amber-200" };
}

/** Aba de Cobranças: faturas a receber agrupadas por cliente, com o status de
 *  cobrança de cada uma e as ações de enviar/copiar link. Busca própria
 *  (independente dos filtros da aba Lançamentos). */
export function CobrancasView() {
  const [invoices, setInvoices] = useState<InvoiceDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [chargingId, setChargingId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  // Feature-045.5 (decisão do dono): período. Em aberto vem SEMPRE (é o que
  // precisa de ação, inclusive vencido de meses atrás); pago/cancelado só do
  // período escolhido — antes a aba trazia todos os recebíveis de sempre.
  const hoje = new Date();
  const [month, setMonth] = useState(
    String(hoje.getMonth() + 1).padStart(2, "0"),
  );
  const [year, setYear] = useState(String(hoje.getFullYear()));

  const fetchData = useCallback(async () => {
    const periodo = new URLSearchParams({ type: "RECEIVABLE" });
    if (month) periodo.set("month", month);
    if (year) periodo.set("year", year);
    const [abertas, doPeriodo] = await Promise.all([
      fetch("/api/painel/financeiro?type=RECEIVABLE&status=PENDING"),
      fetch(`/api/painel/financeiro?${periodo.toString()}`),
    ]);
    if (abertas.ok && doPeriodo.ok) {
      const pendentes: InvoiceDTO[] = (await abertas.json()).invoices ?? [];
      const outras: InvoiceDTO[] = (
        (await doPeriodo.json()).invoices ?? []
      ).filter((i: InvoiceDTO) => i.status !== "PENDING");
      // Mesma ordem que vinha do backend: por vencimento.
      setInvoices(
        [...pendentes, ...outras].sort((a, b) =>
          a.dueDate.localeCompare(b.dueDate),
        ),
      );
    }
    setLoading(false);
  }, [month, year]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const flash = (m: string) => {
    setMsg(m);
    setTimeout(() => setMsg(null), 5000);
  };

  const sendCharge = async (id: string) => {
    setChargingId(id);
    try {
      const res = await fetch(`/api/painel/financeiro/${id}/cobranca`, {
        method: "POST",
      });
      const j = await res.json();
      if (res.ok) {
        flash(`Cobrança enviada para ${j.sentTo}.`);
        fetchData();
      } else {
        flash(j.error || "Não foi possível enviar a cobrança.");
      }
    } finally {
      setChargingId(null);
    }
  };

  const copyLink = async (id: string) => {
    setChargingId(id);
    try {
      const res = await fetch(`/api/painel/financeiro/${id}/cobranca?send=0`, {
        method: "POST",
      });
      const j = await res.json();
      if (res.ok && j.link) {
        try {
          await navigator.clipboard.writeText(j.link);
          flash("Link de pagamento copiado.");
        } catch {
          flash(j.link);
        }
      } else {
        flash(j.error || "Não foi possível gerar o link.");
      }
    } finally {
      setChargingId(null);
    }
  };

  const pendentes = invoices.filter((i) => i.status === "PENDING");
  const cobrados = pendentes.filter((i) => i.chargeSentAt).length;
  const aCobrar = pendentes.length - cobrados;
  const pagos = invoices.filter((i) => i.status === "PAID").length;

  // Agrupa por cliente (mantém a ordem por vencimento que veio do backend).
  const groups = new Map<string, InvoiceDTO[]>();
  for (const i of invoices) {
    const key = i.clientName || "Sem cliente";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(i);
  }

  if (loading) {
    return (
      <PanelSkeleton variant="cards" count={3} label="Carregando cobranças" />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-navy-100/50">
          Em aberto aparece sempre; pagas e canceladas, só do período.
        </p>
        <PeriodoFiltro
          month={month}
          year={year}
          onMonthChange={setMonth}
          onYearChange={setYear}
        />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Summary label="A cobrar" value={aCobrar} accent="text-amber-300" />
        <Summary label="Cobrados" value={cobrados} accent="text-cyan-300" />
        <Summary
          label="Pagos no período"
          value={pagos}
          accent="text-emerald-300"
        />
      </div>

      {msg && (
        <p className="break-all rounded-lg bg-cyan-500/10 px-3 py-2 text-sm text-cyan-200">
          {msg}
        </p>
      )}

      {invoices.length === 0 ? (
        <p className="rounded-xl border border-white/10 bg-white/[0.02] p-6 text-center text-sm text-navy-100/40">
          Nenhuma fatura a receber neste espaço.
        </p>
      ) : (
        <div className="space-y-4">
          {[...groups.entries()].map(([cliente, items]) => {
            const blocked = items.some((i) => i.clientBillingBlocked);
            const totalPend = items
              .filter((i) => i.status === "PENDING")
              .reduce((acc, i) => acc + i.amount, 0);
            return (
              <div
                key={cliente}
                className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]"
              >
                <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5">
                  <span className="flex items-center gap-2 text-sm font-semibold text-white">
                    {blocked && <Lock className="h-3.5 w-3.5 text-red-400" />}
                    {cliente}
                  </span>
                  <span className="text-xs text-navy-100/50">
                    Pendente: {brl.format(totalPend)}
                  </span>
                </div>
                <div className="divide-y divide-white/5">
                  {items.map((i) => {
                    const st = chargeStatus(i);
                    const canCharge = i.status === "PENDING";
                    return (
                      <div
                        key={i.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-navy-100/80">
                            {i.description}
                          </p>
                          <p className="text-xs text-navy-100/40">
                            {brl.format(i.amount)} · vence {fmtDate(i.dueDate)}
                          </p>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] ${st.cls}`}
                        >
                          {st.label}
                        </span>
                        {canCharge && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={chargingId === i.id}
                              onClick={() => sendCharge(i.id)}
                              title={
                                i.chargeSentAt
                                  ? "Reenviar cobrança"
                                  : "Enviar cobrança por e-mail"
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/30 px-2.5 py-1 text-xs font-medium text-cyan-300 transition-colors hover:bg-cyan-500/10 disabled:opacity-50"
                            >
                              <Send className="h-3.5 w-3.5" />
                              {i.chargeSentAt ? "Reenviar" : "Cobrar"}
                            </button>
                            <button
                              type="button"
                              disabled={chargingId === i.id}
                              onClick={() => copyLink(i.id)}
                              title="Copiar link de pagamento (WhatsApp)"
                              className="inline-flex items-center rounded-lg border border-white/15 px-2 py-1 text-xs text-navy-100/70 transition-colors hover:bg-white/5 disabled:opacity-50"
                            >
                              <Link2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Summary({
  label,
  value,
  accent,
}: {
  label: string;
  value: number;
  accent: string;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-center">
      <p className={`text-2xl font-bold ${accent}`}>{value}</p>
      <p className="text-[11px] uppercase tracking-wide text-navy-100/50">
        {label}
      </p>
    </div>
  );
}
