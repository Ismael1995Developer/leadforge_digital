"use client";

/**
 * Margem por cliente e plano (PR 4D.3): receita × custo Bolten × outros custos
 * diretamente atribuíveis, por competência.
 *
 * Tudo vem calculado do servidor. A tela só escolhe competência, cliente e
 * plano. Estimativa e realizado nunca se misturam: a margem realizada só
 * aparece com a competência conciliada; antes disso é "Não conciliado". Receita
 * sem fatura na competência é "Receita não apurada" (diferente de R$ 0,00).
 */

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import type { MarginReport } from "@backend/lib/external-addons/bolten-margin-repository";
import type {
  MarginRow,
  MarginStatus,
} from "@backend/lib/external-addons/bolten-margin";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const STATUS_LABEL: Record<MarginStatus, string> = {
  EM_ANDAMENTO: "Em andamento — estimativa ao vivo",
  FECHADO: "Fechado — previsto congelado",
  CONCILIADO: "Conciliado — custo Bolten real",
};

const STATUS_TONE: Record<MarginStatus, string> = {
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

function pct(value: number | null): string {
  return value === null
    ? ""
    : ` (${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%)`;
}

function marginTone(value: number | null): string {
  if (value === null) return "text-navy-100/50";
  return value < 0 ? "text-red-300" : "text-emerald-300";
}

function estimatedText(row: MarginRow): string {
  if (!row.revenueApurada || row.marginEstimated === null) {
    return "Receita não apurada";
  }
  return `${money(row.marginEstimated)}${pct(row.marginEstimatedPct)}`;
}

function realizedText(row: MarginRow): string {
  if (!row.revenueApurada) return "Receita não apurada";
  if (row.marginRealized === null) return "Não conciliado";
  return `${money(row.marginRealized)}${pct(row.marginRealizedPct)}`;
}

function boltenRealText(row: MarginRow): string {
  return row.boltenReal === null ? "Não conciliado" : money(row.boltenReal);
}

function revenueText(row: MarginRow): string {
  return row.revenueApurada
    ? money(row.revenueExpected)
    : "Receita não apurada";
}

export function BoltenMarginPanel() {
  const [competence, setCompetence] = useState<string | null>(null);
  const [clientId, setClientId] = useState("");
  const [plan, setPlan] = useState("");
  const [report, setReport] = useState<MarginReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [forbidden, setForbidden] = useState(false);

  const load = useCallback(
    async (target: string | null, client: string, planKey: string) => {
      setLoading(true);
      setFailed(false);
      try {
        const params = new URLSearchParams();
        if (target) params.set("competence", target);
        if (client) params.set("clientId", client);
        if (planKey) params.set("plan", planKey);
        const query = params.size > 0 ? `?${params.toString()}` : "";
        const response = await fetch(
          `/api/painel/precifica/external-addons/custo-bolten/margem${query}`,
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
        setReport(json.report as MarginReport);
      } catch {
        setFailed(true);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load(competence, clientId, plan);
  }, [load, competence, clientId, plan]);

  if (forbidden) return null;

  if (loading && !report) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-navy-100/40">
        <Loader2 className="h-4 w-4 animate-spin" />
        Carregando margem por cliente...
      </div>
    );
  }
  if (failed || !report) {
    return (
      <p className="rounded-lg border border-amber-400/20 bg-amber-500/10 p-3 text-sm text-amber-200">
        Não foi possível carregar a margem por cliente.
      </p>
    );
  }

  const { totals } = report;
  const conciliated = report.status === "CONCILIADO";
  const headlineMargin = conciliated
    ? totals.marginRealized
    : totals.marginEstimated;
  const headlinePct = conciliated
    ? totals.marginRealizedPct
    : totals.marginEstimatedPct;

  return (
    <section className="space-y-3" aria-label="Margem por cliente e plano">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h4 className="text-sm font-semibold text-white">
            Margem por cliente — {competenceLabel(report.competence)}
          </h4>
          <p className="text-xs text-navy-100/45">
            Receita das faturas da competência − custo Bolten − outros custos
            ligados ao cliente. Só custos com vínculo explícito entram; aluguel,
            folha e ferramentas gerais não são rateados.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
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
          <label className="text-xs text-navy-100/60">
            <span className="mb-1 block">Cliente</span>
            <select
              value={clientId}
              onChange={(event) => setClientId(event.target.value)}
              className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white"
            >
              <option value="">Todos</option>
              {report.clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-navy-100/60">
            <span className="mb-1 block">Plano</span>
            <select
              value={plan}
              onChange={(event) => setPlan(event.target.value)}
              className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white"
            >
              <option value="">Todos</option>
              {report.plans.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <p>
        <span
          className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[report.status]}`}
        >
          {STATUS_LABEL[report.status]}
        </span>
      </p>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-white/10 bg-navy-950/35 p-3">
          <p className="text-[11px] text-navy-100/45">Receita total</p>
          <p className="text-base font-semibold text-white">
            {money(totals.revenueExpected)}
          </p>
          <p className="text-[11px] text-navy-100/45">
            recebido {money(totals.revenueRealized)}
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-navy-950/35 p-3">
          <p className="text-[11px] text-navy-100/45">
            {conciliated ? "Custo realizado" : "Custo previsto"}
          </p>
          <p className="text-base font-semibold text-white">
            {money(conciliated ? totals.costRealized : totals.costExpected)}
          </p>
          <p className="text-[11px] text-navy-100/45">
            Bolten + outros custos atribuídos
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-navy-950/35 p-3">
          <p className="text-[11px] text-navy-100/45">
            {conciliated ? "Margem realizada" : "Margem estimada"}
          </p>
          <p
            className={`text-base font-semibold ${marginTone(headlineMargin)}`}
          >
            {money(headlineMargin)}
            {pct(headlinePct)}
          </p>
          {!conciliated && (
            <p className="text-[11px] text-navy-100/45">
              Realizada: não conciliado
            </p>
          )}
        </div>
        <div className="rounded-xl border border-white/10 bg-navy-950/35 p-3">
          <p className="text-[11px] text-navy-100/45">
            Clientes sem receita apurada
          </p>
          <p className="text-base font-semibold text-white">
            {totals.clientsWithoutRevenue}
          </p>
        </div>
      </div>

      {!conciliated && report.rows.length > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-amber-200/80">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {report.status === "EM_ANDAMENTO"
            ? "Estimativa ao vivo: receita e custo ainda podem mudar."
            : "Custo Bolten previsto (congelado), sem a conta real conciliada: a margem é estimada."}
        </p>
      )}

      {report.rows.length === 0 ? (
        <p className="rounded-xl border border-white/10 bg-navy-950/35 p-4 text-sm text-navy-100/50">
          Sem receita nem custo atribuído nesta competência.
        </p>
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[960px] text-left text-xs text-navy-100/70">
              <thead className="text-[11px] text-navy-100/45">
                <tr>
                  <th className="p-2">Cliente</th>
                  <th className="p-2">Plano</th>
                  <th className="p-2 text-right">Receita prevista</th>
                  <th className="p-2 text-right">Receita realizada</th>
                  <th className="p-2 text-right">Bolten previsto</th>
                  <th className="p-2 text-right">Bolten real</th>
                  <th className="p-2 text-right">Outros custos</th>
                  <th className="p-2 text-right">Margem estimada</th>
                  <th className="p-2 text-right">Margem realizada</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((row) => (
                  <tr key={row.clientId} className="border-t border-white/5">
                    <td className="p-2 font-semibold text-white">
                      {row.clientName}
                    </td>
                    <td className="p-2">{row.planName}</td>
                    <td className="p-2 text-right">{revenueText(row)}</td>
                    <td className="p-2 text-right">
                      {money(row.revenueRealized)}
                    </td>
                    <td className="p-2 text-right">
                      {money(row.boltenForecast)}
                    </td>
                    <td className="p-2 text-right">{boltenRealText(row)}</td>
                    <td className="p-2 text-right">
                      {money(row.otherCostsExpected)}
                    </td>
                    <td
                      className={`p-2 text-right ${marginTone(row.marginEstimated)}`}
                    >
                      {estimatedText(row)}
                    </td>
                    <td
                      className={`p-2 text-right ${marginTone(row.marginRealized)}`}
                    >
                      {realizedText(row)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="grid gap-2 md:hidden">
            {report.rows.map((row) => (
              <li
                key={row.clientId}
                className="space-y-1 rounded-xl border border-white/10 bg-navy-950/35 p-3 text-xs text-navy-100/70"
              >
                <p className="text-sm font-semibold text-white">
                  {row.clientName}
                </p>
                <p className="text-navy-100/50">{row.planName}</p>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5">
                  <dt className="text-navy-100/45">Receita prevista</dt>
                  <dd>{revenueText(row)}</dd>
                  <dt className="text-navy-100/45">Receita realizada</dt>
                  <dd>{money(row.revenueRealized)}</dd>
                  <dt className="text-navy-100/45">Bolten previsto</dt>
                  <dd>{money(row.boltenForecast)}</dd>
                  <dt className="text-navy-100/45">Bolten real</dt>
                  <dd>{boltenRealText(row)}</dd>
                  <dt className="text-navy-100/45">Outros custos</dt>
                  <dd>{money(row.otherCostsExpected)}</dd>
                  <dt className="text-navy-100/45">Margem estimada</dt>
                  <dd className={marginTone(row.marginEstimated)}>
                    {estimatedText(row)}
                  </dd>
                  <dt className="text-navy-100/45">Margem realizada</dt>
                  <dd className={marginTone(row.marginRealized)}>
                    {realizedText(row)}
                  </dd>
                </dl>
              </li>
            ))}
          </ul>

          {report.byPlan.length > 0 && (
            <div className="space-y-1">
              <h5 className="text-xs font-semibold text-white">Por plano</h5>
              <ul className="grid gap-2 md:grid-cols-2">
                {report.byPlan.map((group) => (
                  <li
                    key={group.planKey}
                    className="rounded-xl border border-white/10 bg-navy-950/35 p-3 text-xs text-navy-100/70"
                  >
                    <p className="text-sm font-semibold text-white">
                      {group.planName}
                    </p>
                    <p>
                      {group.clients} cliente(s) · receita{" "}
                      {money(group.revenueExpected)} · margem estimada{" "}
                      <span className={marginTone(group.marginEstimated)}>
                        {money(group.marginEstimated)}
                        {pct(group.marginEstimatedPct)}
                      </span>
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
