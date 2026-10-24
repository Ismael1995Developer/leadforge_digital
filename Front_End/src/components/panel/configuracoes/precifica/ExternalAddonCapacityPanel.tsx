"use client";

/**
 * Rentabilidade das assinaturas compartilhadas (modelo de agência): quanto a
 * LeadForge paga, quanto da capacidade está em uso e quanta receita os
 * contratos ativos atribuem ao recurso.
 *
 * Todos os números vêm calculados do backend — nada é fixo aqui.
 */

import { useEffect, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { CAPACITY_UNIT_LABEL } from "@backend/lib/external-addons/types";
import type { ExternalAddonCapacityMetricsDTO } from "@backend/lib/external-addons/types";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

function foreign(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "positive" | "negative";
}) {
  return (
    <div>
      <p className="text-[11px] text-navy-100/45">{label}</p>
      <p
        className={`text-sm font-semibold ${
          tone === "positive"
            ? "text-emerald-300"
            : tone === "negative"
              ? "text-red-300"
              : "text-white"
        }`}
      >
        {value}
      </p>
    </div>
  );
}

/**
 * Estado da credencial + teste sob demanda. O booleano vem do backend sem
 * chamada externa; o teste real só sai quando alguém clica — evita bater na
 * API do fornecedor a cada carregamento da tela de Configurações.
 */
function CredentialRow({ configured }: { configured: boolean }) {
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      const response = await fetch("/api/painel/configuracoes/postiz/test", {
        method: "POST",
      });
      const json = await response.json();
      setResult({
        ok: Boolean(json.health?.connected),
        text: json.health?.message ?? "Não foi possível validar a conexão.",
      });
    } catch {
      setResult({ ok: false, text: "Não foi possível validar a conexão." });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-navy-950/30 px-3 py-2">
      <p className="text-xs text-navy-100/60">
        Credencial no servidor:{" "}
        <span
          className={`font-semibold ${configured ? "text-emerald-300" : "text-amber-300"}`}
        >
          <span aria-hidden="true">{configured ? "● " : "○ "}</span>
          {configured ? "Configurada" : "Não configurada"}
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {result && (
          <span
            role="status"
            className={`text-xs ${result.ok ? "text-emerald-300" : "text-red-400"}`}
          >
            {result.ok ? "✓" : "✕"} {result.text}
          </span>
        )}
        <button
          type="button"
          onClick={test}
          disabled={testing || !configured}
          title={
            configured
              ? "Faz uma leitura na API do fornecedor"
              : "Configure a credencial no ambiente do servidor primeiro"
          }
          className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 px-2.5 py-1 text-xs font-medium text-cyan-300 transition-colors hover:bg-cyan-500/10 disabled:opacity-40"
        >
          {testing && <Loader2 className="h-3 w-3 animate-spin" />}
          Testar conexão
        </button>
      </div>
    </div>
  );
}

export function ExternalAddonCapacityPanel() {
  const [metrics, setMetrics] = useState<
    ExternalAddonCapacityMetricsDTO[] | null
  >(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/painel/precifica/external-addons/capacidade")
      .then((response) => (response.ok ? response.json() : null))
      .then((json) => setMetrics(json?.metrics ?? []))
      .catch(() => setMetrics([]))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-navy-100/40">
        <Loader2 className="h-4 w-4 animate-spin" />
        Carregando rentabilidade...
      </div>
    );
  }

  if (!metrics || metrics.length === 0) return null;

  return (
    <div className="space-y-3">
      <div>
        <h4 className="text-sm font-semibold text-white">
          Assinaturas com capacidade
        </h4>
        <p className="text-xs text-navy-100/45">
          Custo fixo do fornecedor rateado por unidade de capacidade — não por
          cliente.
        </p>
      </div>

      {metrics.map((metric) => {
        const unitLabel = metric.capacityUnit
          ? CAPACITY_UNIT_LABEL[metric.capacityUnit]
          : "unidades";
        return (
          <div
            key={metric.externalAddonId}
            className="rounded-xl border border-white/10 bg-navy-950/35 p-4"
          >
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-white">
                  {metric.provider}
                  {metric.planName && (
                    <span className="ml-1.5 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium text-navy-100/70">
                      Plano {metric.planName}
                    </span>
                  )}
                </p>
                <p className="text-xs text-navy-100/45">
                  {metric.commercialName}
                </p>
              </div>
              <p className="text-xs text-navy-100/45">
                {foreign(metric.costAmount, metric.costCurrency)} × câmbio{" "}
                {metric.exchangeRateToBRL.toLocaleString("pt-BR", {
                  minimumFractionDigits: 2,
                })}
              </p>
            </div>

            {metric.credentialConfigured !== null && (
              <CredentialRow configured={metric.credentialConfigured} />
            )}

            {(metric.nearCapacity || metric.overCapacity) && (
              <p
                className={`mb-3 flex items-center gap-1.5 rounded-lg border p-2 text-xs ${
                  metric.overCapacity
                    ? "border-red-400/30 bg-red-500/10 text-red-200"
                    : "border-amber-400/30 bg-amber-500/10 text-amber-200"
                }`}
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                {metric.overCapacity
                  ? `Capacidade excedida: ${metric.usedUnits} de ${metric.capacityUnits} ${unitLabel} em uso. Confirme o limite real no fornecedor.`
                  : `${metric.usedUnits} de ${metric.capacityUnits} ${unitLabel} utilizados.`}
              </p>
            )}

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <Metric label="Custo mensal" value={brl.format(metric.costBRL)} />
              <Metric
                label={`Custo por ${unitLabel.replace(/s$/, "")}`}
                value={brl.format(metric.unitCostBRL)}
              />
              <Metric
                label="Capacidade"
                value={
                  metric.capacityUnits == null
                    ? "—"
                    : `${metric.usedUnits} / ${metric.capacityUnits}`
                }
              />
              <Metric
                label="Utilização"
                value={`${metric.utilizationPercent.toLocaleString("pt-BR", {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                })}%`}
              />
              <Metric
                label="Clientes ativos"
                value={String(metric.activeClientCount)}
              />
              <Metric
                label="Receita add-on"
                value={brl.format(metric.addonRevenue)}
              />
              <Metric
                label="Custo fornecedor"
                value={brl.format(metric.costBRL)}
              />
              <Metric
                label="Lucro bruto"
                value={brl.format(metric.grossProfit)}
                tone={metric.grossProfit >= 0 ? "positive" : "negative"}
              />
              <Metric
                label="Margem efetiva"
                value={`${metric.effectiveMarginPercent.toLocaleString(
                  "pt-BR",
                  {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  },
                )}%`}
                tone={
                  metric.effectiveMarginPercent >= 0 ? "positive" : "negative"
                }
              />
              <Metric
                label="Disponíveis"
                value={
                  metric.availableUnits == null
                    ? "—"
                    : `${metric.availableUnits} ${unitLabel}`
                }
              />
            </div>

            {metric.entitlementsWithoutRevenue > 0 && (
              <p className="mt-3 text-[11px] text-amber-300/80">
                {metric.entitlementsWithoutRevenue} contrato(s) ativo(s) sem
                receita apurada — assinados antes do registro de receita por
                recurso. A receita acima não os inclui.
              </p>
            )}

            {metric.clients.length > 0 && (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[28rem] text-left text-xs">
                  <thead className="text-navy-100/45">
                    <tr>
                      <th className="py-1 font-medium">Cliente</th>
                      <th className="py-1 font-medium">{unitLabel}</th>
                      <th className="py-1 font-medium">Custo alocado</th>
                      <th className="py-1 font-medium">Receita atribuída</th>
                    </tr>
                  </thead>
                  <tbody className="text-navy-100/70">
                    {metric.clients.map((client) => (
                      <tr
                        key={client.clientId}
                        className="border-t border-white/5"
                      >
                        <td className="py-1.5 text-white">
                          {client.clientName}
                        </td>
                        <td className="py-1.5">{client.channelsUsed}</td>
                        <td className="py-1.5">
                          {brl.format(client.allocatedCost)}
                        </td>
                        <td className="py-1.5">
                          {client.attributedRevenue == null
                            ? "não apurada"
                            : brl.format(client.attributedRevenue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
