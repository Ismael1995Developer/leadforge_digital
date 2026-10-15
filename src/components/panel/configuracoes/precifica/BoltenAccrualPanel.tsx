"use client";

/**
 * Apuração mensal do custo Bolten (PR 4D.2): previsto × real por competência,
 * com o pró-rata histórico (dias ativos e dias OFF) e a conciliação com a
 * conta a pagar real do Financeiro.
 *
 * Tudo vem calculado do servidor. A tela só escolhe a competência e dispara
 * "Fechar" / "Conciliar" — quem decide é o backend. Real NÃO conciliado é
 * mostrado como "não conciliado", nunca como zero. Margem completa é do 4D.3.
 */

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import type {
  CompetenceReport,
  CompetenceStatus,
} from "@/lib/external-addons/bolten-cost-accrual-repository";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const STATUS_LABEL: Record<CompetenceStatus, string> = {
  EM_ANDAMENTO: "Em andamento",
  FECHADO: "Fechado (previsto congelado)",
  CONCILIADO: "Conciliado",
};

const STATUS_TONE: Record<CompetenceStatus, string> = {
  EM_ANDAMENTO: "bg-white/10 text-navy-100/70",
  FECHADO: "bg-amber-500/15 text-amber-200",
  CONCILIADO: "bg-emerald-500/15 text-emerald-200",
};

function competenceLabel(competence: string): string {
  const [year, month] = competence.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function money(value: number | null): string {
  return value === null ? "—" : brl.format(value);
}

export function BoltenAccrualPanel() {
  const [competence, setCompetence] = useState<string | null>(null);
  const [report, setReport] = useState<CompetenceReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [busy, setBusy] = useState<"close" | "reconcile" | null>(null);
  const [message, setMessage] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const load = useCallback(async (target: string | null) => {
    setLoading(true);
    setFailed(false);
    try {
      const query = target ? `?competence=${encodeURIComponent(target)}` : "";
      const response = await fetch(
        `/api/painel/precifica/external-addons/custo-bolten/apuracao${query}`,
      );
      if (response.status === 401 || response.status === 403) {
        setForbidden(true);
        return;
      }
      if (!response.ok) {
        setFailed(true);
        return;
      }
      const json = await response.json();
      setReport(json.report as CompetenceReport);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(competence);
  }, [load, competence]);

  async function act(action: "close" | "reconcile") {
    if (!report || busy) return;
    setBusy(action);
    setMessage(null);
    try {
      const response = await fetch(
        "/api/painel/precifica/external-addons/custo-bolten/apuracao",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, competence: report.competence }),
        },
      );
      const json = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!response.ok) {
        setMessage({
          tone: "error",
          text:
            json?.error ??
            "Não foi possível concluir a operação. Tente novamente.",
        });
        return;
      }
      setMessage({
        tone: "ok",
        text:
          action === "close"
            ? "Apuração fechada."
            : "Competência conciliada com a conta a pagar.",
      });
      await load(report.competence);
    } catch {
      setMessage({
        tone: "error",
        text: "Não foi possível concluir a operação. Tente novamente.",
      });
    } finally {
      setBusy(null);
    }
  }

  if (forbidden) return null;

  if (loading && !report) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-navy-100/40">
        <Loader2 className="h-4 w-4 animate-spin" />
        Carregando apuração Bolten...
      </div>
    );
  }
  if (failed || !report) {
    return (
      <p className="rounded-lg border border-amber-400/20 bg-amber-500/10 p-3 text-sm text-amber-200">
        Não foi possível carregar a apuração do custo Bolten.
      </p>
    );
  }

  const { summary } = report;
  const diffTone =
    summary.differenceBRL === null
      ? "text-navy-100/50"
      : summary.differenceBRL > 0
        ? "text-red-300"
        : "text-emerald-300";

  return (
    <section className="space-y-3" aria-label="Apuração mensal Bolten">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h4 className="text-sm font-semibold text-white">
            Apuração Bolten — {competenceLabel(report.competence)}
          </h4>
          <p className="text-xs text-navy-100/45">
            Previsto pró-rata histórico (descontando os dias em que o projeto
            esteve desligado) × custo real da conta a pagar. A apuração é
            analítica: não é despesa e não entra no lucro.
          </p>
        </div>
        <label className="text-xs text-navy-100/60">
          <span className="mb-1 block">Competência</span>
          <select
            value={report.competence}
            onChange={(event) => setCompetence(event.target.value)}
            className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white"
          >
            {report.availableCompetences.map((option) => (
              <option key={option} value={option}>
                {competenceLabel(option)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-white/10 bg-navy-950/35 p-3">
          <p className="text-[11px] text-navy-100/45">Previsto Bolten</p>
          <p className="text-base font-semibold text-white">
            {money(summary.forecastBRL)}
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-navy-950/35 p-3">
          <p className="text-[11px] text-navy-100/45">Real Bolten</p>
          <p className="text-base font-semibold text-white">
            {summary.realBRL === null
              ? "Não conciliado"
              : money(summary.realBRL)}
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-navy-950/35 p-3">
          <p className="text-[11px] text-navy-100/45">Diferença</p>
          <p className={`text-base font-semibold ${diffTone}`}>
            {summary.differenceBRL === null
              ? "—"
              : `${money(summary.differenceBRL)}${
                  summary.differencePercent === null
                    ? ""
                    : ` (${summary.differencePercent.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%)`
                }`}
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-navy-950/35 p-3">
          <p className="text-[11px] text-navy-100/45">Status</p>
          <span
            className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[report.status]}`}
          >
            {STATUS_LABEL[report.status]}
          </span>
        </div>
      </div>

      {report.payable && (
        <p className="text-xs text-navy-100/60">
          Conta a pagar &quot;Repasse Bolten&quot;:{" "}
          {report.payable.status === "PAID"
            ? `paga (${money(report.payable.paidAmount ?? report.payable.amount)})`
            : report.payable.status === "PENDING"
              ? `pendente, valor provisório ${money(report.payable.amount)} — ajuste ao valor cobrado pela Bolten e marque como paga no Financeiro`
              : "cancelada"}
          .
        </p>
      )}

      {message && (
        <p
          role={message.tone === "error" ? "alert" : "status"}
          className={`rounded-lg border p-2 text-xs ${
            message.tone === "error"
              ? "border-red-400/20 bg-red-500/10 text-red-200"
              : "border-emerald-400/20 bg-emerald-500/10 text-emerald-200"
          }`}
        >
          {message.text}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {report.canClose && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void act("close")}
            className="rounded-lg border border-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/5 disabled:opacity-50"
          >
            {busy === "close" ? "Fechando..." : "Fechar apuração"}
          </button>
        )}
        {report.canReconcile && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void act("reconcile")}
            className="rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-white hover:bg-orange-400 disabled:opacity-50"
          >
            {busy === "reconcile" ? "Conciliando..." : "Conciliar competência"}
          </button>
        )}
      </div>

      {report.status === "EM_ANDAMENTO" && report.lines.length > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-amber-200/80">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Cálculo ao vivo: ainda pode mudar e não foi gravado. O fechamento
          mensal congela o previsto e cria a conta a pagar provisória.
        </p>
      )}

      {report.lines.length === 0 ? (
        <p className="rounded-xl border border-white/10 bg-navy-950/35 p-4 text-sm text-navy-100/50">
          Sem custo Bolten nesta competência.
        </p>
      ) : (
        <ul className="grid gap-2 md:grid-cols-2">
          {report.lines.map((line) => (
            <li
              key={`${line.clientId}:${line.featureKey}`}
              className="space-y-1 rounded-xl border border-white/10 bg-navy-950/35 p-3 text-xs text-navy-100/70"
            >
              <p className="text-sm font-semibold text-white">
                {line.clientName}
              </p>
              <p className="text-navy-100/50">{line.toolName}</p>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5">
                <dt className="text-navy-100/45">
                  {line.billingMode === "PER_UNIT_MONTHLY"
                    ? "Usuários-dia"
                    : "Dias cobrados"}
                </dt>
                <dd>{line.unitDays.toLocaleString("pt-BR")}</dd>
                <dt className="text-navy-100/45">Dias ativos</dt>
                <dd>
                  {line.activeDays}/{line.daysInMonth}
                  {line.linkEstimated ? " (vínculo estimado)" : ""}
                </dd>
                <dt className="text-navy-100/45">Dias OFF</dt>
                <dd>{line.offDays}</dd>
                <dt className="text-navy-100/45">Custo unitário</dt>
                <dd>{money(line.unitCostSnapshot)}</dd>
                <dt className="text-navy-100/45">Previsto</dt>
                <dd className="text-white">{money(line.forecastAmount)}</dd>
                <dt className="text-navy-100/45">Real rateado</dt>
                <dd className="text-white">
                  {line.realAmount === null
                    ? "não conciliado"
                    : money(line.realAmount)}
                </dd>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
