"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Ban, CalendarClock, Check, Plus } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { InvoiceForm } from "./InvoiceForm";
import { PagamentoDialog } from "./PagamentoDialog";
import { CancelarLancamentoDialog } from "./CancelarLancamentoDialog";
import { InvoiceStatusBadge } from "./InvoiceStatusBadge";
import type { InvoiceDTO } from "@backend/lib/financeiro/types";
import { groupByMonth } from "@backend/lib/financeiro/dateGroups";
import { brl, fmtDate } from "@backend/lib/financeiro/format";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { PeriodoFiltro } from "./PeriodoFiltro";

/**
 * Planejamento de pagamento de contas — visão das contas A PAGAR agrupadas
 * por mês de vencimento (calendário/planejamento dos próximos meses). Lê os
 * mesmos dados do Financeiro (só filtra PAYABLE); não gera projeção de
 * recorrências futuras ainda não materializadas — só mostra o que já existe
 * como lançamento de verdade (ver botão "Gerar recorrentes" no Financeiro).
 */
export function PlanejamentoContasView({ space }: { space: SpaceConfig }) {
  const [invoices, setInvoices] = useState<InvoiceDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<InvoiceDTO | null>(null);
  const [paying, setPaying] = useState<InvoiceDTO | null>(null);
  const [cancelling, setCancelling] = useState<InvoiceDTO | null>(null);

  // Feature-045.5 (decisão do dono): período por ano. Contas em aberto vêm
  // SEMPRE (inclusive vencidas de anos anteriores); pagas/canceladas só do
  // ano escolhido — antes a tela trazia todas as contas de sempre.
  const [year, setYear] = useState(String(new Date().getFullYear()));

  const fetchData = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const periodo = new URLSearchParams({ type: "PAYABLE" });
      if (year) periodo.set("year", year);
      const [abertas, doPeriodo] = await Promise.all([
        fetch("/api/painel/financeiro?type=PAYABLE&status=PENDING"),
        fetch(`/api/painel/financeiro?${periodo.toString()}`),
      ]);
      if (abertas.ok && doPeriodo.ok) {
        const pendentes: InvoiceDTO[] = (await abertas.json()).invoices ?? [];
        const outras: InvoiceDTO[] = (
          (await doPeriodo.json()).invoices ?? []
        ).filter((i: InvoiceDTO) => i.status !== "PENDING");
        setInvoices(
          [...pendentes, ...outras].sort((a, b) =>
            a.dueDate.localeCompare(b.dueDate),
          ),
        );
      }
    } finally {
      setLoading(false);
    }
  }, [year]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const groups = groupByMonth(invoices);

  return (
    <PanelPage>
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <CalendarClock className={`h-6 w-6 ${space.accent.text}`} />
          <h1 className="text-2xl font-bold text-white">Planejamento</h1>
        </div>
        <div className="flex items-center gap-2">
          <PeriodoFiltro year={year} onYearChange={setYear} />
          <button
            type="button"
            onClick={() => setShowForm(true)}
            className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
          >
            <Plus className="h-4 w-4" />
            Nova conta
          </button>
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando...</p>
      ) : groups.length === 0 ? (
        <div className="rounded-xl border border-white/10 p-12 text-center">
          <CalendarClock className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
          <p className="text-sm text-navy-100/50">
            Nenhuma conta a pagar cadastrada ainda.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {groups.map((group) => (
            <div key={group.key}>
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">
                  {group.label}
                </h2>
                <span className="text-xs text-navy-100/50">
                  Total: {brl.format(group.totalPayable)}
                </span>
              </div>
              <div className="overflow-hidden rounded-xl border border-white/10">
                <ul className="divide-y divide-white/5">
                  {group.items.map((i) => (
                    <li
                      key={i.id}
                      onClick={() => setEditing(i)}
                      className="flex cursor-pointer items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-white">
                          {i.description}
                          {i.category && (
                            <span className="ml-2 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-normal text-navy-100/50">
                              {i.category}
                            </span>
                          )}
                          {i.recurring && (
                            <span className="ml-2 text-[10px] uppercase text-navy-100/30">
                              recorrente
                            </span>
                          )}
                        </p>
                        <p
                          className={`mt-0.5 text-xs ${i.overdue ? "font-medium text-red-300" : "text-navy-100/50"}`}
                        >
                          Vence em {fmtDate(i.dueDate)}
                        </p>
                      </div>
                      <span className="shrink-0 text-right text-sm text-navy-100/70">
                        {brl.format(i.amount)}
                        {i.partial && (
                          <span className="block text-[11px] text-amber-200/80">
                            saldo {brl.format(i.remainingAmount)}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0">
                        <InvoiceStatusBadge invoice={i} paidLabel="Paga" />
                      </span>
                      {i.status === "PENDING" && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPaying(i);
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-500/30 px-2.5 py-1 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/10"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Paga
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ))}
        </div>
      )}

      {showForm && (
        <Modal title="Nova conta a pagar" onClose={() => setShowForm(false)}>
          <InvoiceForm
            defaultType="PAYABLE"
            categories={space.categories}
            showClientField={space.showClients}
            onCancel={() => setShowForm(false)}
            onSuccess={() => {
              setShowForm(false);
              fetchData();
            }}
          />
        </Modal>
      )}
      {paying && (
        <PagamentoDialog
          invoice={paying}
          onClose={() => setPaying(null)}
          onDone={() => {
            setPaying(null);
            fetchData();
          }}
        />
      )}
      {cancelling && (
        <CancelarLancamentoDialog
          invoice={cancelling}
          onClose={() => setCancelling(null)}
          onDone={() => {
            setCancelling(null);
            setEditing(null);
            fetchData();
          }}
        />
      )}
      {editing && !cancelling && (
        <Modal title="Editar conta" onClose={() => setEditing(null)}>
          {editing.status !== "CANCELLED" && (
            <div className="mb-3 flex justify-end">
              <button
                type="button"
                onClick={() => setCancelling(editing)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
              >
                <Ban className="h-3.5 w-3.5" />
                Cancelar com motivo
              </button>
            </div>
          )}
          <InvoiceForm
            initial={editing}
            categories={space.categories}
            showClientField={space.showClients}
            onCancel={() => setEditing(null)}
            onSuccess={() => {
              setEditing(null);
              fetchData();
            }}
          />
        </Modal>
      )}
    </PanelPage>
  );
}
