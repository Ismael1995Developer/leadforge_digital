"use client";

/**
 * Custo Bolten PREVISTO do mês corrente e margem estimada por cliente
 * (PR 4D.1). Somente leitura: nenhuma ação grava ou concilia nada aqui.
 *
 * Todos os números vêm calculados do backend. A tela é uma estimativa — não
 * mostra custo real, não considera a data real de desativação na Bolten e não
 * inclui a taxa do Mercado Pago.
 */

import { useEffect, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import type { BoltenCostForecastReport } from "@backend/lib/external-addons/bolten-cost-live";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

function money(value: number | null): string {
  return value === null ? "—" : brl.format(value);
}

function percent(value: number | null): string {
  return value === null
    ? "—"
    : `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
}

function marginTone(value: number | null): string {
  if (value === null) return "text-navy-100/45";
  return value < 0 ? "text-red-300" : "text-emerald-300";
}

function competenciaLabel(competencia: string): string {
  const [year, month] = competencia.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

export function BoltenCostForecastPanel() {
  const [report, setReport] = useState<BoltenCostForecastReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [forbidden, setForbidden] = useState(false);

  useEffect(() => {
    fetch("/api/painel/precifica/external-addons/custo-previsto")
      .then((response) => {
        if (response.status === 401 || response.status === 403) {
          setForbidden(true);
          return null;
        }
        return response.ok ? response.json() : null;
      })
      .then((json) => {
        if (!json) return;
        if (json.forecast) setReport(json.forecast);
        else setFailed(true);
      })
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-navy-100/40">
        <Loader2 className="h-4 w-4 animate-spin" />
        Carregando custo previsto...
      </div>
    );
  }

  // Sem permissão equivalente ao Precifica: nada de custo na tela.
  if (forbidden) return null;

  if (failed || !report) {
    return (
      <p className="rounded-lg border border-amber-400/20 bg-amber-500/10 p-3 text-sm text-amber-200">
        Não foi possível carregar o custo previsto da Bolten.
      </p>
    );
  }

  const { month, clients, totals } = report;

  return (
    <section className="space-y-3" aria-label="Custo Bolten previsto">
      <div>
        <h4 className="text-sm font-semibold text-white">
          Custo Bolten previsto — {competenciaLabel(month.competencia)}
        </h4>
        <p className="text-xs text-navy-100/45">
          Margem estimada por cliente: receita atribuída − custo Bolten
          previsto, ambos em pró-rata de {month.daysInMonth} dias.
        </p>
      </div>

      <div className="space-y-1.5 rounded-lg border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-100">
        <p className="flex items-start gap-1.5">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Estimativa — não considera ainda a data real de
            desativação/reativação Bolten.
          </span>
        </p>
        <p className="pl-5">
          Valores previstos. O custo real será conciliado com a fatura da Bolten
          em etapa posterior.
        </p>
        <p className="pl-5">Taxa Mercado Pago: não calculada.</p>
      </div>

      {clients.length === 0 ? (
        <p className="rounded-xl border border-white/10 bg-navy-950/35 p-4 text-sm text-navy-100/50">
          Nenhum cliente com projeto Bolten vinculado e ferramenta contratada
          neste mês.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-white/10 bg-navy-950/35">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="text-[11px] text-navy-100/45">
              <tr className="border-b border-white/10">
                <th className="px-3 py-2 font-medium">Cliente / ferramenta</th>
                <th className="px-3 py-2 text-right font-medium">Qtd.</th>
                <th className="px-3 py-2 text-right font-medium">
                  Custo unit.
                </th>
                <th className="px-3 py-2 text-right font-medium">Dias</th>
                <th className="px-3 py-2 text-right font-medium">
                  Custo previsto
                </th>
                <th className="px-3 py-2 text-right font-medium">
                  Receita prevista
                </th>
                <th className="px-3 py-2 text-right font-medium">
                  Margem estimada
                </th>
                <th className="px-3 py-2 text-right font-medium">Margem %</th>
              </tr>
            </thead>
            <tbody>
              {clients.map((client) => {
                const titles = report.contractTitlesByClient[client.clientId];
                return [
                  <tr
                    key={client.clientId}
                    className="border-t border-white/10 bg-white/[0.03]"
                  >
                    <td className="px-3 py-2 font-semibold text-white">
                      {client.clientName}
                      {titles && titles.length > 0 && (
                        <span className="block text-[11px] font-normal text-navy-100/45">
                          {titles.join(" · ")}
                        </span>
                      )}
                      {client.revenueIncomplete && (
                        <span className="block text-[11px] font-normal text-amber-300">
                          Receita não apurada em parte das ferramentas — sem
                          margem.
                        </span>
                      )}
                    </td>
                    <td />
                    <td />
                    <td />
                    <td className="px-3 py-2 text-right font-semibold text-white">
                      {money(client.boltenCostBRL)}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold text-white">
                      {money(client.revenueBRL)}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-semibold ${marginTone(client.marginBRL)}`}
                    >
                      {money(client.marginBRL)}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-semibold ${marginTone(client.marginBRL)}`}
                    >
                      {percent(client.marginPercent)}
                    </td>
                  </tr>,
                  ...client.lines.map((line) => (
                    <tr
                      key={`${client.clientId}:${line.featureKey}`}
                      className="border-t border-white/5 text-navy-100/70"
                    >
                      <td className="py-1.5 pl-6 pr-3">{line.toolName}</td>
                      <td className="px-3 py-1.5 text-right">{line.units}</td>
                      <td className="px-3 py-1.5 text-right">
                        {money(line.unitCostBRL)}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {line.activeDays}/{line.daysInMonth}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {money(line.forecastCostBRL)}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {money(line.forecastRevenueBRL)}
                      </td>
                      <td />
                      <td />
                    </tr>
                  )),
                ];
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-white/20 text-white">
                <td className="px-3 py-2 font-semibold">Totais</td>
                <td />
                <td />
                <td />
                <td className="px-3 py-2 text-right font-semibold">
                  {money(totals.boltenCostBRL)}
                </td>
                <td className="px-3 py-2 text-right font-semibold">
                  {money(totals.revenueBRL)}
                </td>
                <td
                  className={`px-3 py-2 text-right font-semibold ${marginTone(totals.marginBRL)}`}
                >
                  {money(totals.marginBRL)}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {totals.clientsWithoutRevenue > 0 && (
        <p className="text-xs text-navy-100/45">
          {totals.clientsWithoutRevenue} cliente(s) sem receita apurada: o custo
          entra no total, mas receita e margem do total consideram só os
          clientes com receita apurada.
        </p>
      )}
    </section>
  );
}
