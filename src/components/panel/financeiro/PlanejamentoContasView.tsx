"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarClock, Check, Plus, Trash2 } from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import { InvoiceForm } from "./InvoiceForm";
import { INVOICE_STATUS_LABELS, type InvoiceDTO } from "@/lib/financeiro/types";
import type { SpaceConfig } from "@/lib/spaces/config";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  });

/** Chave de agrupamento "AAAA-MM" a partir do vencimento (ISO). */
function monthKey(iso: string): string {
  return iso.slice(0, 7);
}

function monthLabel(key: string): string {
  const [year, month] = key.split("-").map(Number);
  const d = new Date(year!, month! - 1, 1);
  const label = d.toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

interface MonthGroup {
  key: string;
  label: string;
  items: InvoiceDTO[];
  total: number;
}

/** Agrupa contas a pagar por mês de vencimento (assume `invoices` já ordenado por dueDate). */
function groupByMonth(invoices: InvoiceDTO[]): MonthGroup[] {
  const groups: MonthGroup[] = [];
  for (const inv of invoices) {
    const key = monthKey(inv.dueDate);
    let group = groups.at(-1);
    if (!group || group.key !== key) {
      group = { key, label: monthLabel(key), items: [], total: 0 };
      groups.push(group);
    }
    group.items.push(inv);
    group.total += inv.amount;
  }
  return groups;
}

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

  const fetchData = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const res = await fetch("/api/painel/financeiro?type=PAYABLE");
      if (res.ok) {
        const j = await res.json();
        setInvoices(j.invoices ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const markPaid = async (id: string) => {
    await fetch(`/api/painel/financeiro/${id}/pagar`, { method: "POST" });
    fetchData();
  };
  const remove = async (id: string) => {
    setEditing(null);
    await fetch(`/api/painel/financeiro/${id}`, { method: "DELETE" });
    fetchData();
  };

  const groups = groupByMonth(invoices);

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <CalendarClock className={`h-6 w-6 ${space.accent.text}`} />
          <h1 className="text-2xl font-bold text-white">Planejamento</h1>
        </div>
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
        >
          <Plus className="h-4 w-4" />
          Nova conta
        </button>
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
                  Total: {brl.format(group.total)}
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
                      <span className="shrink-0 text-sm text-navy-100/70">
                        {brl.format(i.amount)}
                      </span>
                      <span className="shrink-0">
                        {i.status === "PAID" ? (
                          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">
                            Paga
                          </span>
                        ) : i.overdue ? (
                          <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] text-red-300">
                            Em atraso
                          </span>
                        ) : (
                          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-navy-100/60">
                            {INVOICE_STATUS_LABELS[i.status]}
                          </span>
                        )}
                      </span>
                      {i.status === "PENDING" && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            markPaid(i.id);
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
      {editing && (
        <Modal title="Editar conta" onClose={() => setEditing(null)}>
          <div className="mb-3 flex justify-end">
            <button
              type="button"
              onClick={() => remove(editing.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
          </div>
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
    </div>
  );
}
