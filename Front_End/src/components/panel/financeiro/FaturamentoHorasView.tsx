"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Calculator,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  FileCheck2,
  Receipt,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { brl } from "@backend/lib/financeiro/format";
import {
  BILLING_MODEL_LABEL,
  EXCLUSION_LABEL,
  NON_BILLABLE_LABEL,
  RATE_SOURCE_LABEL,
  RUN_ORIGIN_LABEL,
  RUN_STATUS_LABEL,
  SOURCE_LABEL,
  BILLING_KIND_LABEL,
} from "@backend/lib/faturamento-horas/labels";
import { MONTHLY_INVOICE_DUE_DAYS } from "@backend/lib/faturamento-horas/period";
import { dayKeyInZone } from "@backend/lib/usuarios/classify-hours";
import type {
  BillingPreviewDTO,
  BillingRunDTO,
  BillingRunDetailDTO,
  BillingRunLineDTO,
} from "@backend/lib/faturamento-horas/types";
import type {
  HourlyDashboardCards,
  HourlyReport,
} from "@backend/lib/faturamento-horas/reports";
import type { ProjectBillingDTO } from "@backend/lib/faturamento-horas/billing-model";
import type {
  RunFinanceCategory,
  RunFinanceDTO,
} from "@backend/lib/faturamento-horas/run-finance";
import { HoursGoalsStrip } from "@frontend/components/panel/metas/HoursGoalsStrip";
import { useGoalsOverview } from "@frontend/components/panel/metas/useGoalsOverview";

const API = "/api/painel/financeiro/faturamento-horas";

interface ClientOption {
  id: string;
  companyName: string;
}

type ReportSection =
  "horas" | "projetos" | "chamados" | "clientes" | "estimado" | "fora";

const SECTION_LABEL: Record<ReportSection, string> = {
  horas: "Horas",
  projetos: "Projetos",
  chamados: "Chamados",
  clientes: "Clientes",
  estimado: "Estimado × realizado",
  fora: "Fora da cobrança",
};

/** Abre os Relatórios já num período e numa seção (clique num cartão). */
interface ReportPreset {
  startDate: string;
  endDate: string;
  section: ReportSection;
  /** Muda a cada clique: remonta os Relatórios e gera de novo. */
  key: number;
}

const STATUS_CLS: Record<string, string> = {
  DRAFT: "bg-amber-500/15 text-amber-200",
  FINALIZED: "bg-cyan-500/15 text-cyan-300",
  INVOICED: "bg-emerald-500/15 text-emerald-300",
  CANCELLED: "bg-white/10 text-navy-100/50",
};

function money(cents: number | null | undefined): string {
  return cents == null ? "—" : brl.format(cents / 100);
}

function hours(seconds: number | null | undefined): string {
  if (seconds == null) return "—";
  const total = Math.round(seconds / 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m ? `${h}h${String(m).padStart(2, "0")}` : `${h}h`;
}

function brDate(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function previousMonth(): { start: string; end: string } {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const last = new Date(now.getFullYear(), now.getMonth(), 0);
  return { start: isoDay(first), end: isoDay(last) };
}

async function readError(res: Response, fallback: string): Promise<string> {
  const j = await res.json().catch(() => null);
  return j?.error ?? fallback;
}

export function FaturamentoHorasView() {
  const [cards, setCards] = useState<HourlyDashboardCards | null>(null);
  const [monthlyDraft, setMonthlyDraft] = useState(false);
  const [monthlyAutoInvoice, setMonthlyAutoInvoice] = useState(false);
  const [supported, setSupported] = useState(true);
  const [tab, setTab] = useState<"fechamentos" | "relatorios">("fechamentos");
  const [reportPreset, setReportPreset] = useState<ReportPreset | null>(null);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(
    null,
  );
  const [clients, setClients] = useState<ClientOption[]>([]);
  const goalsOverview = useGoalsOverview();

  const flash = useCallback((text: string, error = false) => {
    setMsg({ text, error });
    setTimeout(() => setMsg(null), 6000);
  }, []);

  const loadSummary = useCallback(async () => {
    const res = await fetch(`${API}/resumo`);
    if (!res.ok) return;
    const j = await res.json();
    setCards(j.cards);
    setMonthlyDraft(j.monthlyDraft);
    setMonthlyAutoInvoice(j.monthlyAutoInvoice);
    setSupported(j.supported);
  }, []);

  useEffect(() => {
    loadSummary();
    fetch("/api/painel/clientes?all=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.clients && setClients(j.clients))
      .catch(() => {});
  }, [loadSummary]);

  const saveMonthly = async (
    body: { enabled: boolean } | { autoInvoice: boolean },
    message: string,
  ) => {
    const res = await fetch(`${API}/configuracao`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      const j = await res.json();
      setMonthlyDraft(j.monthlyDraft);
      setMonthlyAutoInvoice(j.monthlyAutoInvoice);
      flash(message);
    } else {
      flash(await readError(res, "Não foi possível alterar."), true);
    }
  };

  const toggleMonthly = (enabled: boolean) =>
    saveMonthly(
      { enabled },
      enabled
        ? "Fechamento mensal ligado: todo início de mês nasce um rascunho por cliente com horas a cobrar."
        : "Fechamento mensal automático desligado.",
    );

  const toggleAutoInvoice = (enabled: boolean) => {
    if (
      enabled &&
      !window.confirm(
        "Todo início de mês o fechamento será finalizado e lançado como conta a receber, sem revisão. Continuar?",
      )
    ) {
      return;
    }
    return saveMonthly(
      { autoInvoice: enabled },
      enabled
        ? "Lançamento automático ligado: o mês fecha sozinho e a conta a receber aparece em Lançamentos."
        : "Lançamento automático desligado: o fechamento mensal para em rascunho.",
    );
  };

  if (!supported) {
    return (
      <p className="rounded-xl border border-white/10 bg-white/[0.02] p-6 text-center text-sm text-navy-100/50">
        Este espaço não tem clientes — o fechamento por horas não se aplica.
      </p>
    );
  }

  return (
    <div className="space-y-5">
      {goalsOverview && (
        <HoursGoalsStrip
          goals={goalsOverview.goals}
          awaitingCloseSeconds={cards?.awaitingCloseSeconds}
        />
      )}
      <p className="text-xs text-navy-100/50">
        Indicadores do mês corrente
        {cards &&
          ` (${brDate(cards.periodStartDate)} a ${brDate(cards.periodEndDate)})`}
        , todos os clientes. A prévia e o fechamento usam a mesma regra, só no
        cliente e no período escolhidos.
      </p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card label="Horas no mês" value={hours(cards?.totalSeconds)} />
        <Card
          label="Faturáveis"
          value={hours(cards?.billableSeconds)}
          accent="text-emerald-300"
        />
        <Card
          label="Não faturáveis"
          value={hours(cards?.nonBillableSeconds)}
          accent="text-navy-100/70"
        />
        <Card
          label="Fora da cobrança (revisar)"
          value={hours(cards?.excludedSeconds)}
          accent={
            cards?.excludedSeconds ? "text-amber-300" : "text-navy-100/70"
          }
          // Abre os chamados e projetos dessas horas, no mesmo período do card.
          onClick={
            cards?.excludedSeconds
              ? () => {
                  setReportPreset({
                    startDate: cards.periodStartDate,
                    endDate: cards.periodEndDate,
                    section: "fora",
                    key: Date.now(),
                  });
                  setTab("relatorios");
                }
              : undefined
          }
          hint="Ver chamados e projetos"
        />
        <Card
          label="Sem fechamento no mês"
          value={money(cards?.toBillAmountCents)}
          accent="text-amber-200"
        />
        <Card
          label={`A faturar no mês (${cards?.finalizedAwaitingInvoice ?? "—"} fechados sem cobrança)`}
          value={money(cards?.finalizedAmountCents)}
          accent="text-cyan-300"
        />
        <Card
          label="Faturado no mês"
          value={money(cards?.billedAmountCents)}
          accent="text-emerald-300"
        />
        <Card
          label={`Em rascunho no mês (${cards?.draftRuns ?? "—"} rascunho(s) em aberto)`}
          value={money(cards?.draftAmountCents)}
          accent="text-amber-300"
        />
      </div>

      <div className="space-y-2">
        <label className="flex items-center gap-2 text-sm text-navy-100/70">
          <input
            type="checkbox"
            checked={monthlyDraft}
            onChange={(e) => toggleMonthly(e.target.checked)}
            className="h-4 w-4 accent-orange-500"
          />
          Gerar fechamento mensal automático (dia 1º, um por cliente com horas a
          cobrar)
        </label>
        <label
          className={`ml-6 flex items-center gap-2 text-sm ${
            monthlyDraft ? "text-navy-100/70" : "text-navy-100/30"
          }`}
        >
          <input
            type="checkbox"
            checked={monthlyAutoInvoice}
            disabled={!monthlyDraft}
            onChange={(e) => toggleAutoInvoice(e.target.checked)}
            className="h-4 w-4 accent-orange-500"
          />
          Fechar e lançar sozinho: finaliza e cria a conta a receber em
          Lançamentos (vence em {MONTHLY_INVOICE_DUE_DAYS} dias, sem e-mail)
        </label>
      </div>

      {msg && (
        <p
          className={`rounded-lg px-3 py-2 text-sm ${
            msg.error
              ? "bg-red-500/10 text-red-200"
              : "bg-cyan-500/10 text-cyan-200"
          }`}
        >
          {msg.text}
        </p>
      )}

      <div className="flex gap-2 border-b border-white/10">
        {(["fechamentos", "relatorios"] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setTab(v)}
            className={`border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
              tab === v
                ? "border-orange-400 text-white"
                : "border-transparent text-navy-100/50 hover:text-white"
            }`}
          >
            {v === "fechamentos" ? "Fechamentos" : "Relatórios"}
          </button>
        ))}
      </div>

      {tab === "fechamentos" ? (
        <Fechamentos clients={clients} flash={flash} onChange={loadSummary} />
      ) : (
        <Relatorios
          key={reportPreset?.key ?? "relatorios"}
          clients={clients}
          flash={flash}
          preset={reportPreset}
        />
      )}
    </div>
  );
}

function Card({
  label,
  value,
  accent = "text-white",
  onClick,
  hint,
}: {
  label: string;
  value: string;
  accent?: string;
  /** Com clique, o card vira botão que abre o detalhe. */
  onClick?: () => void;
  hint?: string;
}) {
  const body = (
    <>
      <p className={`text-xl font-bold ${accent}`}>{value}</p>
      <p className="text-xs text-navy-100/50">{label}</p>
      {onClick && hint && (
        <p className="mt-1 flex items-center gap-1 text-xs text-orange-300">
          {hint} <ChevronRight className="h-3 w-3" aria-hidden="true" />
        </p>
      )}
    </>
  );
  if (!onClick) {
    return (
      <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-3">
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-left transition-colors hover:border-orange-400/50 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
    >
      {body}
    </button>
  );
}

const inputCls =
  "rounded-lg border border-white/10 bg-navy-900 px-3 py-2 text-sm text-white focus:border-orange-400 focus:outline-none";
const btnCls =
  "inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50";

// ---------------------------------------------------------------------------
// Fechamentos
// ---------------------------------------------------------------------------

function Fechamentos({
  clients,
  flash,
  onChange,
}: {
  clients: ClientOption[];
  flash: (text: string, error?: boolean) => void;
  onChange: () => void;
}) {
  const initial = previousMonth();
  const [clientId, setClientId] = useState("");
  const [startDate, setStartDate] = useState(initial.start);
  const [endDate, setEndDate] = useState(initial.end);
  const [preview, setPreview] = useState<BillingPreviewDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const [runs, setRuns] = useState<BillingRunDTO[]>([]);
  // Falha da lista nunca vira "Nenhum fechamento": esconderia rascunhos.
  const [runsError, setRunsError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const loadRuns = useCallback(async () => {
    const fallback = "Não foi possível carregar os fechamentos.";
    try {
      const res = await fetch(API);
      if (!res.ok) return setRunsError(await readError(res, fallback));
      setRuns((await res.json()).runs ?? []);
      setRunsError(null);
    } catch {
      setRunsError(fallback);
    }
  }, []);

  const openRun = (id: string) => {
    setOpenId(id);
    document
      .getElementById(`fechamento-${id}`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  useEffect(() => {
    loadRuns();
  }, [loadRuns]);

  const body = JSON.stringify({ clientId, startDate, endDate });

  /** Carrega a prévia; devolve a mensagem de erro, ou null. */
  const loadPreview = async (): Promise<string | null> => {
    const res = await fetch(`${API}/previa`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    if (!res.ok) {
      return readError(res, "Não foi possível calcular a prévia.");
    }
    setPreview((await res.json()).preview);
    return null;
  };

  const doPreview = async () => {
    if (!clientId) return flash("Escolha o cliente.", true);
    setBusy(true);
    try {
      const error = await loadPreview();
      if (error) flash(error, true);
    } finally {
      setBusy(false);
    }
  };

  const doCreate = async () => {
    if (!clientId) return flash("Escolha o cliente.", true);
    setBusy(true);
    try {
      const res = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
      if (res.ok) {
        const { run } = await res.json();
        flash(
          "Rascunho gerado. Revise as linhas e finalize quando estiver certo.",
        );
        setPreview(null);
        setOpenId(run.id);
        await loadRuns();
        onChange();
      } else {
        flash(
          await readError(res, "Não foi possível gerar o fechamento."),
          true,
        );
        // "Nada a fechar" (400): a prévia mostra os itens presos em outro
        // fechamento, com o atalho para abri-lo, e os excluídos por motivo.
        if (res.status === 400) await loadPreview();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
        <p className="mb-3 text-sm font-medium text-white">Novo fechamento</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-navy-100/60">
            Cliente
            <select
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              className={`${inputCls} min-w-56`}
            >
              <option value="">Selecione…</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.companyName}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-navy-100/60">
            De
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className={inputCls}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-navy-100/60">
            Até
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className={inputCls}
            />
          </label>
          <button
            type="button"
            onClick={doPreview}
            disabled={busy}
            className={`${btnCls} bg-white/10 text-white hover:bg-white/15`}
          >
            <Eye className="h-4 w-4" /> Pré-visualizar
          </button>
          <button
            type="button"
            onClick={doCreate}
            disabled={busy}
            className={`${btnCls} bg-orange-500 text-white hover:bg-orange-400`}
          >
            <Calculator className="h-4 w-4" /> Gerar rascunho
          </button>
        </div>
        <p className="mt-2 text-xs text-navy-100/40">
          Só entra tempo REALMENTE registrado (cronômetro ou lançamento manual).
          Estimativa nunca é cobrada.
        </p>
      </div>

      {clientId && <ProjectBillingModels clientId={clientId} flash={flash} />}

      {preview && (
        <div className="rounded-xl border border-orange-400/30 bg-orange-500/[0.04] p-4">
          <p className="mb-3 text-sm font-medium text-white">
            Prévia — {preview.clientName}, {brDate(preview.periodStartDate)} a{" "}
            {brDate(preview.periodEndDate)}
            <span className="ml-2 text-xs text-navy-100/40">
              (nada foi gravado)
            </span>
          </p>
          <Totals t={preview.totals} />
          {(preview.warnings.excluded.length > 0 ||
            preview.warnings.alreadyBilledCount > 0 ||
            (preview.warnings.unlinked?.count ?? 0) > 0) && (
            <div className="my-3 space-y-1 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              {preview.warnings.excluded.map((w) => (
                <p key={w.reason} className="flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {w.count} registro(s), {hours(w.seconds)} fora da cobrança:{" "}
                  {EXCLUSION_LABEL[w.reason] ?? w.reason}
                </p>
              ))}
              {preview.warnings.alreadyBilledCount > 0 && (
                <p>
                  {preview.warnings.alreadyBilledCount} item(ns) do período já
                  estão em outro fechamento ativo.
                </p>
              )}
              {preview.warnings.claimedRuns?.map((r) => (
                <p key={r.id} className="flex flex-wrap items-center gap-1.5">
                  {r.count} item(ns) em: {RUN_STATUS_LABEL[r.status]} de{" "}
                  {brDate(r.periodStartDate)} a {brDate(r.periodEndDate)}
                  <button
                    type="button"
                    onClick={() => openRun(r.id)}
                    className="underline hover:text-white"
                  >
                    Abrir fechamento
                  </button>
                </p>
              ))}
              {(preview.warnings.unlinked?.count ?? 0) > 0 && (
                <p className="flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {preview.warnings.unlinked?.count} apontamento(s),{" "}
                  {hours(preview.warnings.unlinked?.seconds ?? 0)} em tarefas
                  sem chamado nem projeto — não são cobrados até serem
                  vinculados.
                </p>
              )}
            </div>
          )}
          <LinesTable lines={preview.lines} timezone={preview.timezone} />
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-white/5 text-left text-xs uppercase text-navy-100/50">
            <tr>
              <th className="px-3 py-2" />
              <th className="px-3 py-2">Cliente</th>
              <th className="px-3 py-2">Período</th>
              <th className="px-3 py-2">Origem</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2 text-right">Projeto</th>
              <th className="px-3 py-2 text-right">Chamado</th>
              <th className="px-3 py-2 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {runsError ? (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-red-200">
                  <span role="alert">{runsError}</span>{" "}
                  <button
                    type="button"
                    onClick={loadRuns}
                    className="ml-2 inline-flex items-center gap-1 underline hover:text-white"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Tentar de novo
                  </button>
                </td>
              </tr>
            ) : (
              runs.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="px-3 py-6 text-center text-navy-100/40"
                  >
                    Nenhum fechamento neste espaço.
                  </td>
                </tr>
              )
            )}
            {runs.map((r) => (
              <Fragment key={r.id}>
                <tr
                  id={`fechamento-${r.id}`}
                  className="cursor-pointer border-t border-white/5 hover:bg-white/[0.03]"
                  onClick={() => setOpenId(openId === r.id ? null : r.id)}
                >
                  <td className="px-3 py-2 text-navy-100/50">
                    {openId === r.id ? (
                      <ChevronDown className="h-4 w-4" />
                    ) : (
                      <ChevronRight className="h-4 w-4" />
                    )}
                  </td>
                  <td className="px-3 py-2 text-white">{r.clientName}</td>
                  <td className="px-3 py-2 text-navy-100/70">
                    {brDate(r.periodStartDate)} – {brDate(r.periodEndDate)}
                  </td>
                  <td className="px-3 py-2 text-navy-100/60">
                    {RUN_ORIGIN_LABEL[r.origin]}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${STATUS_CLS[r.status]}`}
                    >
                      {RUN_STATUS_LABEL[r.status]}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right text-navy-100/70">
                    {hours(r.projectSeconds)}
                  </td>
                  <td className="px-3 py-2 text-right text-navy-100/70">
                    {hours(r.ticketSeconds)}
                  </td>
                  <td className="px-3 py-2 text-right font-medium text-white">
                    {money(r.totalAmountCents)}
                  </td>
                </tr>
                {openId === r.id && (
                  <tr className="border-t border-white/5 bg-white/[0.02]">
                    <td colSpan={8} className="px-3 py-3">
                      <RunDetail
                        id={r.id}
                        flash={flash}
                        onChange={async () => {
                          await loadRuns();
                          onChange();
                        }}
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Modalidade de cobrança dos projetos do cliente e adicionais do HYBRID. */
function ProjectBillingModels({
  clientId,
  flash,
}: {
  clientId: string;
  flash: (text: string, error?: boolean) => void;
}) {
  const [projects, setProjects] = useState<ProjectBillingDTO[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(
      `${API}/projetos?clientId=${encodeURIComponent(clientId)}`,
    );
    setProjects(res.ok ? ((await res.json()).projects ?? []) : []);
  }, [clientId]);

  useEffect(() => {
    load();
  }, [load]);

  const patch = async (path: string, payload: unknown, ok: string) => {
    setBusy(true);
    try {
      const res = await fetch(`${API}/projetos/${path}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        flash(ok);
        await load();
      } else {
        flash(await readError(res, "Não foi possível salvar."), true);
      }
    } finally {
      setBusy(false);
    }
  };

  if (!projects?.length) return null;

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
      <p className="text-sm font-medium text-white">
        Modalidade de cobrança dos projetos
      </p>
      <p className="mb-3 text-xs text-navy-100/40">
        Só projeto “Por hora” (ou tarefa adicional autorizada em “Híbrido”) tem
        horas cobradas aqui. Sem modalidade, nada do projeto é cobrado. Rascunho
        já gerado só muda após “Recalcular”.
      </p>
      <ul className="space-y-3">
        {projects.map((p) => (
          <li key={p.id} className="rounded-lg bg-white/5 px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm text-white">{p.name}</span>
              <select
                value={p.billingModel ?? ""}
                disabled={busy}
                onChange={(e) =>
                  patch(
                    p.id,
                    { billingModel: e.target.value },
                    `Modalidade de “${p.name}” atualizada.`,
                  )
                }
                className={inputCls}
                aria-label={`Modalidade de ${p.name}`}
              >
                {p.billingModel == null && (
                  <option value="" disabled>
                    Não definida — nada é cobrado
                  </option>
                )}
                {Object.entries(BILLING_MODEL_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            {p.billingModel === "HYBRID" && (
              <div className="mt-2 space-y-1">
                {p.tasks.length === 0 && (
                  <p className="text-xs text-navy-100/40">
                    Nenhuma tarefa planejada neste projeto.
                  </p>
                )}
                {p.tasks.map((t) => (
                  <label
                    key={t.id}
                    className="flex items-center gap-2 text-xs text-navy-100/70"
                  >
                    <input
                      type="checkbox"
                      checked={t.authorized}
                      disabled={busy}
                      onChange={(e) =>
                        patch(
                          `${p.id}/tarefas/${t.id}`,
                          { authorized: e.target.checked },
                          e.target.checked
                            ? `“${t.title}” autorizada como adicional.`
                            : `Autorização de “${t.title}” revogada.`,
                        )
                      }
                      className="h-3.5 w-3.5 accent-orange-500"
                    />
                    {t.title}
                    {t.authorized && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">
                        adicional autorizado
                      </span>
                    )}
                  </label>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Totals({ t }: { t: BillingPreviewDTO["totals"] }) {
  return (
    <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-5">
      <Mini
        label="Horas projeto"
        value={`${hours(t.projectSeconds)} · ${money(t.projectAmountCents)}`}
      />
      <Mini
        label="Horas chamado"
        value={`${hours(t.ticketSeconds)} · ${money(t.ticketAmountCents)}`}
      />
      <Mini label="Não faturáveis" value={hours(t.nonBillableSeconds)} />
      <Mini label="Taxas fixas" value={money(t.fixedFeesAmountCents)} />
      <Mini label="Total" value={money(t.totalAmountCents)} strong />
    </div>
  );
}

const FINANCE_CATEGORY_LABEL: Record<RunFinanceCategory, string> = {
  PROJECT: "Projetos",
  TICKET: "Chamados",
  FEES: "Taxas fixas",
  NON_BILLABLE: "Não faturável (garantia/cortesia)",
};

const INVOICE_STATUS_LABEL: Record<string, string> = {
  PENDING: "a receber",
  PAID: "paga",
  CANCELLED: "cancelada",
};

/** Etapas nunca se somam: o mesmo valor está em no máximo uma delas. */
function RunFinancePanel({ finance: f }: { finance: RunFinanceDTO }) {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
        <Mini label="Previsto (rascunho)" value={money(f.expectedCents)} />
        <Mini label="A faturar (fechado)" value={money(f.toInvoiceCents)} />
        <Mini label="Faturado (cobrança)" value={money(f.billedCents)} />
        <Mini label="A receber (fatura)" value={money(f.receivableCents)} />
        <Mini label="Recebido (caixa)" value={money(f.receivedCents)} />
        {f.cost && (
          <>
            <Mini
              label="Custo das horas"
              value={
                f.cost.laborCostCents == null
                  ? "Não disponível"
                  : money(f.cost.laborCostCents)
              }
            />
            <Mini
              label="Margem"
              value={
                f.cost.marginCents == null
                  ? "Não disponível"
                  : money(f.cost.marginCents)
              }
            />
          </>
        )}
      </div>
      {f.invoice && (
        <p className="text-xs text-navy-100/60">
          Fatura {INVOICE_STATUS_LABEL[f.invoice.status] ?? f.invoice.status}
          {" · "}
          {f.invoice.paidAt
            ? `paga em ${brDate(f.invoice.paidAt)}`
            : `vence em ${brDate(f.invoice.dueDate)}`}
        </p>
      )}
      {f.cost && (
        <div className="overflow-x-auto rounded-lg border border-white/10">
          <table className="w-full min-w-[520px] text-xs">
            <thead className="text-navy-100/50">
              <tr className="text-left">
                <th className="px-3 py-2 font-medium">Categoria</th>
                <th className="px-3 py-2 text-right font-medium">Horas</th>
                <th className="px-3 py-2 text-right font-medium">Receita</th>
                <th className="px-3 py-2 text-right font-medium">Custo</th>
                <th className="px-3 py-2 text-right font-medium">Margem</th>
              </tr>
            </thead>
            <tbody>
              {f.cost.breakdown.map((b) => (
                <tr key={b.category} className="border-t border-white/5">
                  <td className="px-3 py-1.5 text-white">
                    {FINANCE_CATEGORY_LABEL[b.category]}
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    {b.category === "FEES" ? "—" : hours(b.seconds)}
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    {money(b.revenueCents)}
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    {b.costCents == null
                      ? "Não disponível"
                      : money(b.costCents)}
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    {money(b.marginCents)}
                  </td>
                </tr>
              ))}
              <tr className="border-t border-white/10 font-semibold text-white">
                <td className="px-3 py-1.5">Total</td>
                <td />
                <td />
                <td className="px-3 py-1.5 text-right">
                  {f.cost.laborCostCents == null
                    ? "Custo não disponível"
                    : money(f.cost.laborCostCents)}
                </td>
                <td className="px-3 py-1.5 text-right">
                  {money(f.cost.marginCents)}
                </td>
              </tr>
            </tbody>
          </table>
          {f.cost.secondsWithoutCost > 0 && (
            <p className="px-3 pb-2 text-xs text-amber-200">
              {hours(f.cost.secondsWithoutCost)} sem custo/hora configurado para
              o colaborador: custo e margem ficam indisponíveis.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Mini({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div className="rounded-lg bg-white/5 px-3 py-2">
      <p className={strong ? "font-bold text-orange-300" : "text-white"}>
        {value}
      </p>
      <p className="text-xs text-navy-100/50">{label}</p>
    </div>
  );
}

/**
 * Linhas do fechamento. A data é o dia da sessão no fuso do FECHAMENTO — o
 * mesmo que decidiu o período. Cortar a ISO em UTC mostrava como "01/10" uma
 * sessão de 30/09 depois das 21h (Brasília), como se fosse de outro mês.
 */
function LinesTable({
  lines,
  timezone,
}: {
  lines: BillingRunLineDTO[];
  timezone: string;
}) {
  if (!lines.length) {
    return <p className="text-sm text-navy-100/40">Nenhuma linha.</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="text-left uppercase text-navy-100/40">
          <tr>
            <th className="px-2 py-1">Data</th>
            <th className="px-2 py-1">Origem</th>
            <th className="px-2 py-1">Descrição</th>
            <th className="px-2 py-1">Executor</th>
            <th className="px-2 py-1 text-right">Horas</th>
            <th className="px-2 py-1 text-right">Taxa/h</th>
            <th className="px-2 py-1">Fonte da taxa</th>
            <th className="px-2 py-1 text-right">Valor</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr
              key={l.id}
              className={`border-t border-white/5 ${l.billable ? "" : "text-navy-100/50"}`}
            >
              <td className="px-2 py-1">
                {brDate(dayKeyInZone(new Date(l.sourceOccurredAt), timezone))}
              </td>
              <td className="px-2 py-1">
                {SOURCE_LABEL[l.sourceType] ?? l.sourceType}
              </td>
              <td className="px-2 py-1">
                {l.description}
                {!l.billable && l.nonBillableReason && (
                  <span className="ml-1 rounded bg-white/10 px-1.5 py-0.5">
                    Não faturável:{" "}
                    {NON_BILLABLE_LABEL[l.nonBillableReason] ??
                      l.nonBillableReason}
                  </span>
                )}
              </td>
              <td className="px-2 py-1">{l.performerName ?? "—"}</td>
              <td className="px-2 py-1 text-right">
                {l.workedSeconds == null ? "—" : hours(l.workedSeconds)}
              </td>
              <td className="px-2 py-1 text-right">
                {money(l.hourlyRateCents)}
              </td>
              <td className="px-2 py-1">
                {RATE_SOURCE_LABEL[l.rateSource] ?? l.rateSource}
              </td>
              <td className="px-2 py-1 text-right text-white">
                {money(l.amountCents)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RunDetail({
  id,
  flash,
  onChange,
}: {
  id: string;
  flash: (text: string, error?: boolean) => void;
  onChange: () => void | Promise<void>;
}) {
  const [run, setRun] = useState<BillingRunDetailDTO | null>(null);
  const [finance, setFinance] = useState<RunFinanceDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const [dueDate, setDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + MONTHLY_INVOICE_DUE_DAYS);
    return isoDay(d);
  });

  const load = useCallback(async () => {
    const res = await fetch(`${API}/${id}`);
    if (res.ok) {
      const data = await res.json();
      setRun(data.run);
      setFinance(data.finance ?? null);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const action = async (path: string, ok: string, payload?: unknown) => {
    setBusy(true);
    try {
      const res = await fetch(`${API}/${id}/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload ? JSON.stringify(payload) : undefined,
      });
      if (res.ok) {
        flash(ok);
        await load();
        await onChange();
      } else {
        flash(await readError(res, "Ação não concluída."), true);
      }
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    if (!run) return;
    const reason =
      run.status === "INVOICED"
        ? window.prompt(
            "Estornar cancela a fatura (se ainda não paga) e devolve as horas. Motivo (obrigatório):",
          )
        : run.status === "FINALIZED"
          ? window.prompt(
              "Motivo do cancelamento (obrigatório para fechamento finalizado):",
            )
          : window.confirm(
                "Cancelar este rascunho? As horas voltam a ficar disponíveis.",
              )
            ? ""
            : null;
    if (reason === null) return;
    action(
      "cancelar",
      run.status === "INVOICED"
        ? "Fechamento estornado: fatura cancelada e horas disponíveis de novo."
        : "Fechamento cancelado; as horas voltaram a ficar disponíveis.",
      { reason },
    );
  };

  if (!run) return <p className="text-sm text-navy-100/40">Carregando…</p>;

  return (
    <div className="space-y-3">
      <Totals t={run} />
      {finance && <RunFinancePanel finance={finance} />}
      {run.cancelReason && (
        <p className="text-xs text-navy-100/50">
          Motivo do cancelamento: {run.cancelReason}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {run.status === "DRAFT" && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => action("recalcular", "Rascunho recalculado.")}
              className={`${btnCls} bg-white/10 text-white hover:bg-white/15`}
            >
              <RefreshCw className="h-4 w-4" /> Recalcular
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                window.confirm(
                  "Finalizar congela linhas, taxas e total. Continuar?",
                ) && action("finalizar", "Fechamento finalizado.")
              }
              className={`${btnCls} bg-cyan-600 text-white hover:bg-cyan-500`}
            >
              <FileCheck2 className="h-4 w-4" /> Finalizar
            </button>
          </>
        )}
        {run.status === "FINALIZED" && run.totalAmountCents > 0 && (
          <>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className={inputCls}
              aria-label="Vencimento"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                action(
                  "cobranca",
                  "Conta a receber lançada em Lançamentos (nenhum e-mail enviado).",
                  { dueDate },
                )
              }
              className={`${btnCls} bg-emerald-600 text-white hover:bg-emerald-500`}
            >
              <Receipt className="h-4 w-4" /> Gerar cobrança
            </button>
          </>
        )}
        {run.status !== "CANCELLED" && (
          <button
            type="button"
            disabled={busy}
            onClick={cancel}
            className={`${btnCls} bg-red-500/15 text-red-200 hover:bg-red-500/25`}
          >
            <XCircle className="h-4 w-4" />{" "}
            {run.status === "INVOICED" ? "Estornar" : "Cancelar"}
          </button>
        )}
        {run.status !== "CANCELLED" && (
          <a
            href={`/dashboard/financeiro/fechamentos/${id}/relatorio`}
            className={`${btnCls} bg-white/5 text-navy-100/80 hover:bg-white/10`}
          >
            <Eye className="h-4 w-4" /> Relatório do cliente
          </a>
        )}
        <a
          href={`${API}/${id}/exportar?formato=csv`}
          className={`${btnCls} bg-white/5 text-navy-100/80 hover:bg-white/10`}
        >
          <Download className="h-4 w-4" /> CSV
        </a>
        <a
          href={`${API}/${id}/exportar?formato=xlsx`}
          className={`${btnCls} bg-white/5 text-navy-100/80 hover:bg-white/10`}
        >
          <Download className="h-4 w-4" /> XLSX
        </a>
      </div>
      <LinesTable lines={run.lines} timezone={run.timezone} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Relatórios
// ---------------------------------------------------------------------------

function Relatorios({
  clients,
  flash,
  preset = null,
}: {
  clients: ClientOption[];
  flash: (text: string, error?: boolean) => void;
  preset?: ReportPreset | null;
}) {
  const initial = previousMonth();
  const [startDate, setStartDate] = useState(
    preset?.startDate ?? initial.start,
  );
  const [endDate, setEndDate] = useState(preset?.endDate ?? initial.end);
  const [clientId, setClientId] = useState("");
  const [section, setSection] = useState<ReportSection>(
    preset?.section ?? "horas",
  );
  const [report, setReport] = useState<HourlyReport | null>(null);
  const [loading, setLoading] = useState(false);

  const query = () => {
    const p = new URLSearchParams({ startDate, endDate });
    if (clientId) p.set("clientId", clientId);
    return p;
  };

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API}/relatorios?${query()}`);
      if (res.ok) setReport((await res.json()).report);
      else
        flash(
          await readError(res, "Não foi possível gerar o relatório."),
          true,
        );
    } finally {
      setLoading(false);
    }
  };

  // Veio de um card: gera na hora, com o período do card.
  useEffect(() => {
    if (preset) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só ao montar
  }, []);

  const exportHref = (formato: "csv" | "xlsx") => {
    const p = query();
    p.set("secao", section);
    p.set("formato", formato);
    return `${API}/relatorios/exportar?${p}`;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-navy-100/60">
          De
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className={inputCls}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-navy-100/60">
          Até
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className={inputCls}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-navy-100/60">
          Cliente
          <select
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            className={`${inputCls} min-w-48`}
          >
            <option value="">Todos</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.companyName}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className={`${btnCls} bg-orange-500 text-white hover:bg-orange-400`}
        >
          {loading ? "Carregando…" : "Gerar relatório"}
        </button>
      </div>

      {report && (
        <>
          <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
            <Mini
              label="Horas realizadas"
              value={hours(report.hours.totalSeconds)}
            />
            <Mini
              label="Faturáveis / não faturáveis"
              value={`${hours(report.hours.billableSeconds)} / ${hours(report.hours.nonBillableSeconds)}`}
            />
            <Mini
              label="Valor faturável"
              value={money(report.finance.billableAmountCents)}
            />
            <Mini
              label="Sem fechamento"
              value={money(report.finance.toBillAmountCents)}
            />
            <Mini
              label="Previsto (rascunho)"
              value={money(report.finance.draftAmountCents)}
            />
            <Mini
              label="A faturar (fechado)"
              value={money(report.finance.finalizedAmountCents)}
            />
            <Mini
              label="Faturado (cobrança)"
              value={money(report.finance.billedAmountCents)}
              strong
            />
            <Mini
              label="Do faturado: a receber"
              value={money(report.finance.receivableAmountCents)}
            />
            <Mini
              label="Do faturado: recebido"
              value={money(report.finance.receivedAmountCents)}
            />
            {report.canSeeCost && (
              <>
                <Mini
                  label="Custo das horas"
                  value={money(report.finance.laborCostCents)}
                />
                <Mini
                  label={
                    report.finance.marginCents == null &&
                    report.finance.secondsWithoutCost
                      ? `Margem indisponível: ${hours(report.finance.secondsWithoutCost)} sem custo/hora`
                      : "Margem"
                  }
                  value={money(report.finance.marginCents)}
                />
              </>
            )}
          </div>

          {report.hours.excluded.length > 0 && (
            <div className="space-y-1 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              {report.hours.excluded.map((w) => (
                <p key={w.reason}>
                  {hours(w.seconds)} fora da cobrança —{" "}
                  {EXCLUSION_LABEL[w.reason] ?? w.reason} ({w.count})
                </p>
              ))}
            </div>
          )}
          {report.hours.fixedPriceSeconds > 0 && (
            <p className="rounded-lg bg-white/5 px-3 py-2 text-xs text-navy-100/60">
              {hours(report.hours.fixedPriceSeconds)} em projetos de preço
              fechado: contam no realizado e no custo; a receita vem do
              contrato, não do fechamento por horas.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 border-b border-white/10">
            {(Object.keys(SECTION_LABEL) as ReportSection[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSection(s)}
                className={`border-b-2 px-3 py-2 text-sm transition-colors ${
                  section === s
                    ? "border-orange-400 text-white"
                    : "border-transparent text-navy-100/50 hover:text-white"
                }`}
              >
                {SECTION_LABEL[s]}
              </button>
            ))}
            <span className="ml-auto flex gap-2 pb-1">
              <a
                href={exportHref("csv")}
                className={`${btnCls} bg-white/5 text-navy-100/80 hover:bg-white/10`}
              >
                <Download className="h-4 w-4" /> CSV
              </a>
              <a
                href={exportHref("xlsx")}
                className={`${btnCls} bg-white/5 text-navy-100/80 hover:bg-white/10`}
              >
                <Download className="h-4 w-4" /> XLSX
              </a>
            </span>
          </div>

          <ReportTable report={report} section={section} />
        </>
      )}
    </div>
  );
}

function ReportTable({
  report,
  section,
}: {
  report: HourlyReport;
  section: ReportSection;
}) {
  let head: string[] = [];
  let rows: Array<Array<ReactNode>> = [];
  switch (section) {
    case "horas":
      head = ["Colaborador", "Total", "Faturáveis", "Não faturáveis", "Valor"];
      if (report.canSeeCost) head.push("Custo");
      rows = report.byUser.map((r) => {
        const row = [
          r.name,
          hours(r.totalSeconds),
          hours(r.billableSeconds),
          hours(r.nonBillableSeconds),
          money(r.amountCents),
        ];
        if (report.canSeeCost) row.push(money(r.laborCostCents));
        return row;
      });
      break;
    case "projetos":
      head = [
        "Projeto",
        "Cliente",
        "Estimado",
        "Realizado (período)",
        "Realizado (total)",
        "Faturável",
        "Chamados não faturáveis",
        "Valor horas",
        "Taxas fixas",
      ];
      rows = report.byProject.map((r) => [
        r.name,
        r.clientName ?? "—",
        hours(r.estimatedMinutes * 60),
        hours(r.actualSeconds),
        hours(r.actualAllTimeSeconds),
        hours(r.billableSeconds),
        hours(r.linkedTicketNonBillableSeconds),
        money(r.amountCents),
        money(r.fixedFeesAmountCents),
      ]);
      break;
    case "chamados":
      head = [
        "Chamado",
        "Cliente",
        "Faturamento",
        "Estimado",
        "Realizado (período)",
        "Realizado (total)",
        "Taxa/h",
        "Valor",
      ];
      rows = report.byTicket.map((r) => [
        r.label,
        r.clientName ?? "—",
        BILLING_KIND_LABEL[r.billingKind] ?? r.billingKind,
        r.estimatedMinutes == null ? "—" : hours(r.estimatedMinutes * 60),
        hours(r.actualSeconds),
        hours(r.actualAllTimeSeconds),
        money(r.hourlyRateCents),
        money(r.amountCents),
      ]);
      break;
    case "clientes":
      head = [
        "Cliente",
        "Horas projeto",
        "Horas chamado",
        "Não faturáveis",
        "Faturável",
        "Sem fechamento",
        "A faturar",
        "Faturado",
      ];
      rows = report.byClient.map((r) => [
        r.name,
        hours(r.projectSeconds),
        hours(r.ticketSeconds),
        hours(r.nonBillableSeconds),
        money(r.billableAmountCents),
        money(r.toBillAmountCents),
        money(r.finalizedAmountCents),
        money(r.billedAmountCents),
      ]);
      break;
    case "estimado":
      head = ["Tipo", "Item", "Estimado", "Realizado", "Diferença", "%"];
      rows = report.estimateVsActual.map((r) => [
        r.kind === "PROJECT" ? "Projeto" : "Chamado",
        r.label,
        hours(r.estimatedMinutes * 60),
        hours(r.actualSeconds),
        `${r.differenceSeconds < 0 ? "−" : "+"}${hours(Math.abs(r.differenceSeconds))}`,
        r.differencePercent == null
          ? "sem estimativa"
          : `${r.differencePercent > 0 ? "+" : ""}${r.differencePercent}%`,
      ]);
      break;
    case "fora":
      head = ["Origem", "Item", "Cliente", "Motivo", "Horas", "Lançamentos"];
      rows = report.excludedItems.map((r) => [
        r.kind === "PROJECT" ? "Projeto" : "Chamado",
        r.id ? (
          <Link
            href={
              r.kind === "PROJECT"
                ? `/dashboard/planejamentos/${r.id}`
                : `/dashboard/tickets/${r.id}`
            }
            className="text-orange-300 underline-offset-2 hover:underline"
          >
            {r.label}
          </Link>
        ) : (
          r.label
        ),
        r.clientName ?? "—",
        EXCLUSION_LABEL[r.reason] ?? r.reason,
        hours(r.seconds),
        String(r.count),
      ]);
      break;
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-white/10">
      <table className="w-full text-sm">
        <thead className="bg-white/5 text-left text-xs uppercase text-navy-100/50">
          <tr>
            {head.map((h) => (
              <th key={h} className="px-3 py-2">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td
                colSpan={head.length}
                className="px-3 py-6 text-center text-navy-100/40"
              >
                Sem dados no período.
              </td>
            </tr>
          )}
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-white/5">
              {row.map((cell, j) => (
                <td
                  key={j}
                  className={`px-3 py-2 ${j === 0 ? "text-white" : "text-navy-100/70"}`}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
