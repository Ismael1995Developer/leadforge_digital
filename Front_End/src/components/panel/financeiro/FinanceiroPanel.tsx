"use client";

import { Fragment, useCallback, useEffect, useState, useRef } from "react";
import {
  Wallet,
  Plus,
  Ban,
  Check,
  RefreshCw,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  Users,
  Send,
  Link2,
  Lock,
  Trash2,
  Building2,
} from "lucide-react";
import Link from "next/link";
import { Modal } from "@frontend/components/panel/Modal";
import { InvoiceForm } from "./InvoiceForm";
import { DistribuicaoModal } from "./DistribuicaoModal";
import { PagamentoDialog } from "./PagamentoDialog";
import { CancelarLancamentoDialog } from "./CancelarLancamentoDialog";
import { InvoiceStatusBadge } from "./InvoiceStatusBadge";
import { CobrancasView } from "./CobrancasView";
import { FaturamentoHorasView } from "./FaturamentoHorasView";
import {
  INVOICE_LINE_TYPE_LABELS,
  type InvoiceDTO,
  type InvoiceType,
  type InvoiceStatus,
  type FinanceStats,
} from "@backend/lib/financeiro/types";
import { groupByMonth } from "@backend/lib/financeiro/dateGroups";
import { brl, fmtDate, MONTH_OPTIONS } from "@backend/lib/financeiro/format";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import type { SpaceConfig } from "@backend/lib/spaces/config";

type TypeTab = "" | InvoiceType;

type SortColumn =
  | "description"
  | "clientName"
  | "amount"
  | "dueDate"
  | "status";
type SortDirection = "asc" | "desc";

// Pendente antes de Pago/Cancelado — não é ordem alfabética, é a ordem que
// importa pro usuário (o que ainda precisa de ação primeiro).
const STATUS_SORT_ORDER: Record<InvoiceStatus, number> = {
  PENDING: 0,
  PAID: 1,
  CANCELLED: 2,
};

function compareInvoices(
  a: InvoiceDTO,
  b: InvoiceDTO,
  column: SortColumn,
): number {
  switch (column) {
    case "description":
      return a.description.localeCompare(b.description, "pt-BR");
    case "clientName":
      return (a.clientName ?? "").localeCompare(b.clientName ?? "", "pt-BR");
    case "amount":
      return a.amount - b.amount;
    case "dueDate":
      return a.dueDate.localeCompare(b.dueDate);
    case "status":
      return STATUS_SORT_ORDER[a.status] - STATUS_SORT_ORDER[b.status];
  }
}

/** Rótulo do cartão de cada categoria com indicador próprio. */
const SEPARATE_CATEGORY_CARD: Record<
  string,
  { label: string; accent: string }
> = {
  Dívida: { label: "Dívidas", accent: "text-amber-300" },
  Investimentos: { label: "Investimentos", accent: "text-sky-300" },
};

/** Mês ("01".."12") e ano de hoje — o filtro sempre abre no mês atual. */
function currentMonthYear() {
  const now = new Date();
  return {
    month: String(now.getMonth() + 1).padStart(2, "0"),
    year: String(now.getFullYear()),
  };
}

export function FinanceiroPanel({ space }: { space: SpaceConfig }) {
  const [invoices, setInvoices] = useState<InvoiceDTO[]>([]);
  const [stats, setStats] = useState<FinanceStats | null>(null);
  const [canDelete, setCanDelete] = useState(false);
  const [canViewConsolidated, setCanViewConsolidated] = useState(false);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [typeTab, setTypeTab] = useState<TypeTab>("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [monthFilter, setMonthFilter] = useState(
    () => currentMonthYear().month,
  );
  const [yearFilter, setYearFilter] = useState(() => currentMonthYear().year);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<InvoiceDTO | null>(null);
  const [paying, setPaying] = useState<InvoiceDTO | null>(null);
  const [cancelling, setCancelling] = useState<InvoiceDTO | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingInvoice, setDeletingInvoice] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [genMsg, setGenMsg] = useState<string | null>(null);
  const [showDistribuicao, setShowDistribuicao] = useState(false);
  const [viewMode, setViewMode] = useState<
    "lancamentos" | "cobrancas" | "horas"
  >("lancamentos");
  const [payoutMsg, setPayoutMsg] = useState<string | null>(null);
  const [chargingId, setChargingId] = useState<string | null>(null);
  const [chargeMsg, setChargeMsg] = useState<string | null>(null);
  const [sortColumn, setSortColumn] = useState<SortColumn>("status");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");

  const toggleSort = (column: SortColumn) => {
    if (column === sortColumn) {
      setSortDirection((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortColumn(column);
      setSortDirection("asc");
    }
  };

  const fetchData = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const params = new URLSearchParams();
      if (typeTab) params.set("type", typeTab);
      if (overdueOnly) params.set("overdue", "1");
      if (categoryFilter) params.set("category", categoryFilter);
      if (monthFilter) params.set("month", monthFilter);
      if (yearFilter) params.set("year", yearFilter);
      const res = await fetch(`/api/painel/financeiro?${params.toString()}`);
      if (res.ok) {
        const j = await res.json();
        setInvoices(j.invoices ?? []);
        setStats(j.stats ?? null);
        setCanDelete(j.canDelete === true);
        setCanViewConsolidated(j.canViewConsolidated === true);
      }
    } finally {
      setLoading(false);
    }
  }, [typeTab, overdueOnly, categoryFilter, monthFilter, yearFilter]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const flashCharge = (msg: string) => {
    setChargeMsg(msg);
    setTimeout(() => setChargeMsg(null), 5000);
  };

  const sendCharge = async (id: string) => {
    setChargingId(id);
    try {
      const res = await fetch(`/api/painel/financeiro/${id}/cobranca`, {
        method: "POST",
      });
      const j = await res.json();
      if (res.ok) {
        flashCharge(`Cobrança enviada para ${j.sentTo}.`);
        fetchData();
      } else {
        flashCharge(j.error || "Não foi possível enviar a cobrança.");
      }
    } finally {
      setChargingId(null);
    }
  };

  const copyChargeLink = async (id: string) => {
    setChargingId(id);
    try {
      const res = await fetch(`/api/painel/financeiro/${id}/cobranca?send=0`, {
        method: "POST",
      });
      const j = await res.json();
      if (res.ok && j.link) {
        try {
          await navigator.clipboard.writeText(j.link);
          flashCharge("Link de pagamento copiado.");
        } catch {
          flashCharge(j.link);
        }
      } else {
        flashCharge(j.error || "Não foi possível gerar o link.");
      }
    } finally {
      setChargingId(null);
    }
  };
  const generateRecurring = async () => {
    setGenerating(true);
    setGenMsg(null);
    try {
      const res = await fetch("/api/painel/financeiro/recorrentes", {
        method: "POST",
      });
      const j = await res.json();
      if (res.ok) {
        const n: number = j.created ?? 0;
        setGenMsg(
          n === 0
            ? "Nenhuma cobrança nova a gerar este mês."
            : `${n} cobrança${n === 1 ? "" : "s"} gerada${n === 1 ? "" : "s"}.`,
        );
        if (n > 0) fetchData();
      } else {
        setGenMsg("Não foi possível gerar agora.");
      }
    } finally {
      setGenerating(false);
      setTimeout(() => setGenMsg(null), 5000);
    }
  };

  const closeEditing = () => {
    setEditing(null);
    setConfirmDelete(false);
    setDeleteError(null);
  };

  // Exclusão lógica: some da lista e dos indicadores, e fica na auditoria.
  const deleteInvoice = async (id: string) => {
    setDeletingInvoice(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/painel/financeiro/${id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        setDeleteError(j?.error || "Não foi possível excluir o lançamento.");
        return;
      }
      closeEditing();
      fetchData();
    } catch {
      setDeleteError("Sem resposta do servidor.");
    } finally {
      setDeletingInvoice(false);
    }
  };

  const onDistribuicaoDone = (msg: string) => {
    setPayoutMsg(msg);
    fetchData();
    setTimeout(() => setPayoutMsg(null), 5000);
  };

  // Dívida e Investimentos: fora de a pagar/receber/pago, com cartão próprio;
  // por último, o total pago no período (tudo somado). Só no espaço que tem
  // essas categorias — nos demais `categoriasSeparadas` vem vazio.
  const separadas = stats?.categoriasSeparadas ?? [];
  const separateKpis = separadas.length
    ? [
        ...separadas.map((c) => {
          const card = SEPARATE_CATEGORY_CARD[c.category];
          const detail = [
            `Pago ${brl.format(c.pago)}`,
            `A pagar ${brl.format(c.aPagar)}`,
            ...(c.recebido ? [`Recebido ${brl.format(c.recebido)}`] : []),
            ...(c.aReceber ? [`A receber ${brl.format(c.aReceber)}`] : []),
          ].join(" · ");
          return {
            label: card?.label ?? c.category,
            value: c.pago + c.aPagar,
            accent: card?.accent ?? "text-white",
            detail,
          };
        }),
        {
          label:
            monthFilter && yearFilter
              ? "Total pago no mês"
              : "Total pago no período",
          value: stats?.totalPago ?? 0,
          accent: "text-fuchsia-300",
          detail: "Inclui dívidas e investimentos",
        },
      ]
    : [];

  const kpis: {
    label: string;
    value: number;
    accent: string;
    detail?: string;
  }[] = [
    {
      label: "A receber",
      value: stats?.aReceber ?? 0,
      accent: "text-cyan-300",
    },
    {
      label: "Recebido",
      value: stats?.recebido ?? 0,
      accent: "text-emerald-300",
    },
    { label: "A pagar", value: stats?.aPagar ?? 0, accent: "text-orange-300" },
    { label: "Pago", value: stats?.pago ?? 0, accent: "text-violet-300" },
    ...(space.showProfitDistribution
      ? [
          {
            label: "Lucro do período",
            value: stats?.lucroPeriodo ?? 0,
            accent:
              (stats?.lucroPeriodo ?? 0) >= 0
                ? "text-emerald-300"
                : "text-red-300",
          },
          // `lucroAcumulado` embute a folha: o backend devolve `null` a quem
          // não pode ver remuneração. Cair num `?? 0` mostraria "R$ 0,00" como
          // se fosse o lucro real da empresa — omitir é o honesto.
          ...(stats && stats.lucroAcumulado !== null
            ? [
                {
                  label: "Lucro acum. disponível",
                  value: stats.lucroAcumulado,
                  accent:
                    stats.lucroAcumulado >= 0
                      ? "text-emerald-300"
                      : "text-red-300",
                },
              ]
            : []),
        ]
      : []),
    {
      label: `Em atraso${stats?.emAtrasoCount ? ` (${stats.emAtrasoCount})` : ""}`,
      value: stats?.emAtrasoTotal ?? 0,
      accent: "text-red-300",
    },
    // Financeiro Pessoal (o espaço com Dívida e Investimentos): no lugar do
    // saldo previsto, o que falta pagar somando tudo; o saldo de caixa fica no
    // dashboard do espaço (pedido do dono, 2026-10-28). Empresas não mudam.
    ...(separadas.length
      ? [
          {
            label:
              monthFilter && yearFilter
                ? "Falta pagar no mês"
                : "Falta pagar no período",
            value: stats?.totalAPagar ?? 0,
            accent: "text-amber-300",
            detail: "Inclui dívidas e investimentos",
          },
        ]
      : [
          {
            label: "Saldo previsto",
            value: stats?.saldoPrevisto ?? 0,
            accent:
              (stats?.saldoPrevisto ?? 0) >= 0
                ? "text-emerald-300"
                : "text-red-300",
          },
          // Mesmo motivo do lucro acumulado: sem permissão o saldo de caixa
          // vem nulo, e um zero inventado seria pior que a ausência do cartão.
          ...(stats && stats.saldoCaixa !== null
            ? [
                {
                  label: "Saldo de caixa",
                  value: stats.saldoCaixa,
                  accent:
                    stats.saldoCaixa >= 0 ? "text-emerald-300" : "text-red-300",
                },
              ]
            : []),
        ]),
    ...separateKpis,
  ];

  const allGroups = groupByMonth(invoices);
  // O ano atual entra sempre: o filtro abre nele mesmo sem lançamento.
  const availableYears = [
    ...new Set([
      ...allGroups.map((g) => g.key.slice(0, 4)),
      currentMonthYear().year,
    ]),
  ].sort();
  const groups = allGroups.filter((g) => {
    const [y, m] = g.key.split("-");
    if (yearFilter && y !== yearFilter) return false;
    if (monthFilter && m !== monthFilter) return false;
    return true;
  });

  const tab = (key: TypeTab, label: string) => (
    <button
      type="button"
      onClick={() => setTypeTab(key)}
      className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
        typeTab === key
          ? "bg-white/10 text-white"
          : "text-navy-100/60 hover:bg-white/5 hover:text-white"
      }`}
    >
      {label}
    </button>
  );

  const sortedByActiveColumn = (items: InvoiceDTO[]) =>
    [...items].sort(
      (a, b) =>
        compareInvoices(a, b, sortColumn) * (sortDirection === "asc" ? 1 : -1),
    );

  const invoiceRow = (i: InvoiceDTO) => (
    <tr
      key={i.id}
      onClick={() => setEditing(i)}
      className="cursor-pointer border-b border-white/5 transition-colors hover:bg-white/5"
    >
      <td className="px-4 py-3 font-medium text-white">
        <span
          className={`mr-2 inline-block h-2 w-2 rounded-full ${
            i.type === "RECEIVABLE" ? "bg-cyan-400" : "bg-orange-400"
          }`}
        />
        {i.description}
        {i.category && (
          <span className="ml-2 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-normal text-navy-100/50">
            {i.category}
          </span>
        )}
        {i.lineType && (
          <span className="ml-2 rounded-full bg-cyan-500/15 px-2 py-0.5 text-[10px] font-normal text-cyan-300">
            {INVOICE_LINE_TYPE_LABELS[i.lineType]}
          </span>
        )}
        {i.recurring && (
          <span className="ml-2 text-[10px] uppercase text-navy-100/30">
            recorrente
          </span>
        )}
      </td>
      {space.showClients && (
        <td className="px-4 py-3 text-navy-100/60">
          <span className="inline-flex items-center gap-1">
            {i.clientBillingBlocked && (
              <Lock
                className="h-3 w-3 text-red-400"
                aria-label="Cliente bloqueado por inadimplência"
              />
            )}
            {i.clientName || "—"}
          </span>
        </td>
      )}
      <td className="px-4 py-3 text-navy-100/70">
        {brl.format(i.amount)}
        {i.partial && (
          <span className="block text-[11px] text-amber-200/80">
            saldo {brl.format(i.remainingAmount)}
          </span>
        )}
      </td>
      <td
        className={`px-4 py-3 ${i.overdue ? "font-medium text-red-300" : "text-navy-100/60"}`}
      >
        {fmtDate(i.dueDate)}
      </td>
      <td className="px-4 py-3">
        <InvoiceStatusBadge invoice={i} />
      </td>
      <td className="px-4 py-3 text-right">
        <div className="flex items-center justify-end gap-1.5">
          {i.type === "RECEIVABLE" && i.status === "PENDING" && (
            <>
              <button
                type="button"
                disabled={chargingId === i.id}
                title={
                  i.chargeSentAt
                    ? `Cobrança enviada em ${fmtDate(i.chargeSentAt)} — reenviar`
                    : "Enviar cobrança por e-mail"
                }
                onClick={(e) => {
                  e.stopPropagation();
                  sendCharge(i.id);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/30 px-2.5 py-1 text-xs font-medium text-cyan-300 transition-colors hover:bg-cyan-500/10 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                {i.chargeSentAt ? "Reenviar" : "Cobrar"}
              </button>
              <button
                type="button"
                disabled={chargingId === i.id}
                title="Copiar link de pagamento (WhatsApp)"
                onClick={(e) => {
                  e.stopPropagation();
                  copyChargeLink(i.id);
                }}
                className="inline-flex items-center rounded-lg border border-white/15 px-2 py-1 text-xs text-navy-100/70 transition-colors hover:bg-white/5 disabled:opacity-50"
              >
                <Link2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          {i.status === "PENDING" && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setPaying(i);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 px-2.5 py-1 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/10"
            >
              <Check className="h-3.5 w-3.5" />
              Pago
            </button>
          )}
        </div>
      </td>
    </tr>
  );

  const subHeaderRow = (label: string) => (
    <tr key={label} className="border-b border-white/5 bg-white/[0.015]">
      <td
        colSpan={space.showClients ? 6 : 5}
        className="px-4 py-1 text-[11px] font-medium uppercase tracking-wider text-navy-100/40"
      >
        {label}
      </td>
    </tr>
  );

  const sortableHeader = (column: SortColumn, label: string) => (
    <th className="px-4 py-3 font-medium">
      <button
        type="button"
        onClick={() => toggleSort(column)}
        className="flex items-center gap-1 hover:text-white"
      >
        {label}
        {sortColumn === column ? (
          sortDirection === "asc" ? (
            <ArrowUp className="h-3 w-3" />
          ) : (
            <ArrowDown className="h-3 w-3" />
          )
        ) : (
          <ArrowUpDown className="h-3 w-3 opacity-30" />
        )}
      </button>
    </th>
  );

  return (
    <PanelPage>
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Wallet className={`h-6 w-6 ${space.accent.text}`} />
          <h1 className="text-2xl font-bold text-white">
            {space.nav.finance ?? "Financeiro"}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          {canViewConsolidated && (
            <Link
              href="/dashboard/financeiro/consolidado"
              title="Receitas, despesas e metas somando os espaços da empresa"
              className="inline-flex items-center gap-2 rounded-lg border border-emerald-400/30 px-3 py-2 text-sm font-medium text-emerald-200 transition-colors hover:bg-emerald-500/10 hover:text-white"
            >
              <Building2 className="h-4 w-4" aria-hidden="true" />
              Visão da empresa
            </Link>
          )}
          <button
            type="button"
            onClick={generateRecurring}
            disabled={generating}
            title="Gera a próxima cobrança das recorrentes cujo ciclo chegou"
            className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50"
          >
            <RefreshCw
              className={`h-4 w-4 ${generating ? "animate-spin" : ""}`}
            />
            Gerar recorrentes
          </button>
          {space.showProfitDistribution && (
            <button
              type="button"
              onClick={() => setShowDistribuicao(true)}
              title={
                stats?.partial
                  ? "Restrito ao responsável pela conta e a quem ele liberar"
                  : "Distribuir lucro aos sócios (por lucro do mês ou lucro acumulado)"
              }
              className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
            >
              {stats?.partial ? (
                <Lock className="h-4 w-4" />
              ) : (
                <Users className="h-4 w-4" />
              )}
              Distribuir lucro
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowForm(true)}
            className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
          >
            <Plus className="h-4 w-4" />
            Novo lançamento
          </button>
        </div>
      </div>

      {genMsg && (
        <p className="mb-4 rounded-lg bg-cyan-500/10 px-3 py-2 text-sm text-cyan-200">
          {genMsg}
        </p>
      )}
      {payoutMsg && (
        <p className="mb-4 rounded-lg bg-cyan-500/10 px-3 py-2 text-sm text-cyan-200">
          {payoutMsg}
        </p>
      )}
      {chargeMsg && (
        <p className="mb-4 break-all rounded-lg bg-cyan-500/10 px-3 py-2 text-sm text-cyan-200">
          {chargeMsg}
        </p>
      )}

      {/* Um parcial rotulado como total é desinformação: quem não pode ver
          remuneração recebe números que a excluem, e precisa saber disso. */}
      {stats?.partial && (
        <p className="mb-3 rounded-lg border border-amber-400/30 bg-amber-400/10 px-4 py-2 text-xs text-amber-200/90">
          Estes números não incluem salários, pró-labore nem distribuição de
          lucro — eles são restritos ao responsável pela conta e a quem ele
          liberar (Configurações › Usuários › Acesso ao Financeiro). Os totais
          abaixo são parciais.
        </p>
      )}

      {/* KPIs */}
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-5">
        {kpis.map((k) => (
          <div
            key={k.label}
            className="rounded-xl border border-white/10 bg-white/5 px-4 py-3"
          >
            <p className={`text-xl font-bold ${k.accent}`}>
              {loading ? "—" : brl.format(k.value)}
            </p>
            <p className="text-xs text-navy-100/50">{k.label}</p>
            {k.detail && !loading && (
              <p className="mt-0.5 text-[11px] text-navy-100/40">{k.detail}</p>
            )}
          </div>
        ))}
      </div>

      {space.showClients && (
        <div className="mb-4 flex gap-2 border-b border-white/10">
          {(["lancamentos", "cobrancas", "horas"] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setViewMode(v)}
              className={`border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
                viewMode === v
                  ? "border-orange-400 text-white"
                  : "border-transparent text-navy-100/50 hover:text-white"
              }`}
            >
              {v === "lancamentos"
                ? "Lançamentos"
                : v === "cobrancas"
                  ? "Cobranças"
                  : "Horas"}
            </button>
          ))}
        </div>
      )}

      {viewMode === "horas" ? (
        <FaturamentoHorasView />
      ) : viewMode === "cobrancas" ? (
        <CobrancasView />
      ) : (
        <>
          {/* Filtros */}
          <div className="mb-4 flex flex-wrap items-center gap-2">
            {tab("", "Tudo")}
            {tab("RECEIVABLE", "A receber")}
            {tab("PAYABLE", "A pagar")}
            <label className="ml-2 flex items-center gap-2 text-sm text-navy-100/60">
              <input
                type="checkbox"
                checked={overdueOnly}
                onChange={(e) => setOverdueOnly(e.target.checked)}
                className="h-4 w-4 accent-orange-500"
              />
              Só em atraso
            </label>
            <select
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value)}
              className="ml-auto rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
            >
              <option value="" className="bg-navy-950">
                Todos os meses
              </option>
              {MONTH_OPTIONS.map((label, idx) => (
                <option
                  key={label}
                  value={String(idx + 1).padStart(2, "0")}
                  className="bg-navy-950"
                >
                  {label}
                </option>
              ))}
            </select>
            <select
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
              className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
            >
              <option value="" className="bg-navy-950">
                Todos os anos
              </option>
              {availableYears.map((y) => (
                <option key={y} value={y} className="bg-navy-950">
                  {y}
                </option>
              ))}
            </select>
            {(space.categories?.length ?? 0) > 0 && (
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
              >
                <option value="" className="bg-navy-950">
                  Todas as categorias
                </option>
                {space.categories?.map((c) => (
                  <option key={c} value={c} className="bg-navy-950">
                    {c}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="overflow-hidden rounded-xl border border-white/10">
            {loading ? (
              <div className="p-8 text-center text-sm text-navy-100/40">
                Carregando...
              </div>
            ) : invoices.length === 0 ? (
              <div className="p-12 text-center">
                <Wallet className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
                <p className="text-sm text-navy-100/50">
                  Nenhum lançamento. Crie o primeiro!
                </p>
              </div>
            ) : groups.length === 0 ? (
              <div className="p-12 text-center">
                <Wallet className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
                <p className="text-sm text-navy-100/50">
                  Nenhum lançamento nesse período.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="border-b border-white/10 bg-white/5 text-xs uppercase tracking-wider text-navy-100/40">
                    <tr>
                      {sortableHeader("description", "Descrição")}
                      {space.showClients &&
                        sortableHeader("clientName", "Cliente")}
                      {sortableHeader("amount", "Valor")}
                      {sortableHeader("dueDate", "Vencimento")}
                      {sortableHeader("status", "Status")}
                      <th className="px-4 py-3" />
                    </tr>
                  </thead>
                  <tbody>
                    {groups.map((group) => {
                      const entradas = sortedByActiveColumn(
                        group.items.filter((i) => i.type === "RECEIVABLE"),
                      );
                      const saidas = sortedByActiveColumn(
                        group.items.filter((i) => i.type === "PAYABLE"),
                      );
                      return (
                        <Fragment key={group.key}>
                          <tr className="border-b border-white/10 bg-white/[0.03]">
                            <td
                              colSpan={space.showClients ? 6 : 5}
                              className="px-4 py-2 text-xs font-semibold text-navy-100/70"
                            >
                              {group.label}
                              <span className="ml-3 font-normal text-navy-100/40">
                                Receitas: {brl.format(group.totalReceivable)} ·
                                Despesas: {brl.format(group.totalPayable)}
                              </span>
                            </td>
                          </tr>
                          {entradas.length > 0 && (
                            <>
                              {subHeaderRow("Entradas")}
                              {entradas.map(invoiceRow)}
                            </>
                          )}
                          {saidas.length > 0 && (
                            <>
                              {subHeaderRow("Saídas")}
                              {saidas.map(invoiceRow)}
                            </>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {showDistribuicao && (
        <DistribuicaoModal
          onClose={() => setShowDistribuicao(false)}
          onDone={onDistribuicaoDone}
        />
      )}
      {showForm && (
        <Modal title="Novo lançamento" onClose={() => setShowForm(false)}>
          <InvoiceForm
            defaultType={typeTab || "RECEIVABLE"}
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
            closeEditing();
            fetchData();
          }}
        />
      )}
      {editing && !cancelling && (
        <Modal title="Editar lançamento" onClose={closeEditing}>
          {(editing.status !== "CANCELLED" || canDelete) && (
            <div className="mb-3 flex flex-wrap justify-end gap-2">
              {editing.status !== "CANCELLED" && (
                <button
                  type="button"
                  onClick={() => setCancelling(editing)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
                >
                  <Ban className="h-3.5 w-3.5" />
                  Cancelar com motivo
                </button>
              )}
              {canDelete && (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete(true);
                    setDeleteError(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Excluir
                </button>
              )}
            </div>
          )}
          {confirmDelete && (
            <div
              role="alert"
              className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-100"
            >
              <p>
                Excluir <strong>{editing.description}</strong>? O lançamento
                some da lista e deixa de contar nos indicadores. A exclusão fica
                registrada na auditoria.
              </p>
              {deleteError && (
                <p className="mt-2 text-xs text-red-200">{deleteError}</p>
              )}
              <div className="mt-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  disabled={deletingInvoice}
                  className="rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 disabled:opacity-50"
                >
                  Voltar
                </button>
                <button
                  type="button"
                  onClick={() => deleteInvoice(editing.id)}
                  disabled={deletingInvoice}
                  className="rounded-lg bg-red-500/80 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-500 disabled:opacity-50"
                >
                  {deletingInvoice ? "Excluindo…" : "Confirmar exclusão"}
                </button>
              </div>
            </div>
          )}
          <InvoiceForm
            initial={editing}
            categories={space.categories}
            showClientField={space.showClients}
            onCancel={closeEditing}
            onSuccess={() => {
              closeEditing();
              fetchData();
            }}
          />
        </Modal>
      )}
    </PanelPage>
  );
}
