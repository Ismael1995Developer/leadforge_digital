"use client";

import { useEffect, useState } from "react";
import { usePackageLabels } from "@frontend/components/panel/saas/usePackageLabels";
import Link from "next/link";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import type { SaasMetrics } from "@backend/lib/saas-metrics/types";

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const percent = (value: number | null) =>
  value === null ? "—" : `${value.toLocaleString("pt-BR")}%`;

function monthLabel(key: string): string {
  const [year, month] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

const STATUS_LABEL: Record<string, string> = {
  active: "Ativo",
  past_due: "Em atraso",
  cancel_at_period_end: "Cancela no fim do período",
};

function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "alert";
}) {
  return (
    <Card className="border-white/10 bg-white/5">
      <CardContent className="p-4">
        <p className="text-xs text-navy-100/70">{label}</p>
        <p
          className={`text-2xl font-semibold tabular-nums ${tone === "alert" ? "text-amber-300" : ""}`}
        >
          {value}
        </p>
        {hint ? <p className="text-xs text-navy-100/60">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

/**
 * Aba Financeiro da Gestão SaaS (Feature-020.3). Só leitura: todo número vem
 * calculado do servidor. Com a cobrança desligada, os valores são de TESTE
 * (preço de teste × pacotes concedidos pela equipe) e a tela diz isso.
 */
export function SaasFinanceiroView() {
  const packageLabels = usePackageLabels();
  const [data, setData] = useState<SaasMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    (async () => {
      try {
        const res = await fetch("/api/painel/saas/financeiro", {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error("api");
        setData((await res.json()) as SaasMetrics);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [reload]);

  if (loading) {
    return (
      <div aria-busy="true" aria-live="polite" className="space-y-3">
        <Skeleton className="h-24 w-full bg-white/10" />
        <span className="sr-only">Carregando financeiro</span>
      </div>
    );
  }
  if (error || !data) {
    return (
      <div role="alert" className="space-y-3">
        <p className="text-sm text-orange-200">
          Não foi possível carregar o financeiro.
        </p>
        <Button
          type="button"
          variant="outline"
          className="text-orange-300"
          onClick={() => setReload((n) => n + 1)}
        >
          Tentar de novo
        </Button>
      </div>
    );
  }

  const empty = data.payingOrganizations === 0 && data.churn.startCount === 0;
  const maxGrowth = Math.max(1, ...data.growth.map((g) => g.newContracts));
  const change = data.mrrChangePercent;

  return (
    <div className="space-y-4">
      {data.simulated ? (
        <p
          role="status"
          className="flex flex-wrap items-center gap-2 text-sm text-amber-200"
        >
          <Badge variant="warning" size="sm">
            Simulado
          </Badge>
          A cobrança está desligada: os valores são de teste (preço de teste ×
          pacotes concedidos pela equipe) e não são receita real.
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Receita mensal (MRR)"
          value={brl(data.mrrCents)}
          hint={
            change === null
              ? `${data.windowDays} dias: sem base para comparar`
              : `${change > 0 ? "+" : ""}${percent(change)} em ${data.windowDays} dias`
          }
        />
        <Stat label="Receita anual (ARR)" value={brl(data.arrCents)} />
        <Stat
          label="Receita média por cliente"
          value={data.arpaCents === null ? "—" : brl(data.arpaCents)}
          hint={`${data.payingOrganizations} organização(ões) pagando`}
        />
        <Stat
          label="Inadimplência"
          value={`${data.delinquency.contracts}`}
          hint={
            data.delinquency.overdueCharges > 0
              ? `${brl(data.delinquency.overdueCents)} vencido em ${data.delinquency.overdueCharges} cobrança(s)`
              : "nenhuma cobrança vencida"
          }
          tone={data.delinquency.contracts > 0 ? "alert" : undefined}
        />
        <Stat
          label="Churn de clientes"
          value={percent(data.churn.logoPercent)}
          hint={
            data.churn.startCount === 0
              ? "sem base no início do período"
              : `${data.churn.churnedCount} de ${data.churn.startCount} em ${data.windowDays} dias`
          }
        />
        <Stat
          label="Churn de receita"
          value={percent(data.churn.revenuePercent)}
          hint={
            data.churn.churnedMrrCents > 0
              ? `${brl(data.churn.churnedMrrCents)} perdidos`
              : undefined
          }
        />
        <Stat
          label="Custo de IA"
          value={brl(data.aiCostCents)}
          hint="a IA não está disponível nos planos do SaaS"
        />
        <Stat
          label="Margem operacional"
          value={percent(data.marginPercent)}
          hint="indisponível: sem custos cadastrados para o SaaS"
        />
      </div>

      {empty ? (
        <p role="status" className="text-sm text-navy-100/70">
          Ainda não há contratos de pacote pago. Os números aparecem quando a
          equipe conceder um plano ou o primeiro cliente assinar.
        </p>
      ) : null}

      <Card className="border-white/10 bg-white/5">
        <CardContent className="space-y-3 p-4">
          <h2 className="text-base font-semibold">Contratos novos por mês</h2>
          <ul className="space-y-2" aria-label="Contratos novos por mês">
            {data.growth.map((g) => (
              <li
                key={g.month}
                className="grid grid-cols-[4rem_1fr_2rem] items-center gap-3 text-sm"
              >
                <span className="text-navy-100/70">{monthLabel(g.month)}</span>
                <span aria-hidden="true" className="h-2 rounded bg-white/10">
                  <span
                    className="block h-2 rounded bg-cyan-400"
                    style={{ width: `${(g.newContracts / maxGrowth) * 100}%` }}
                  />
                </span>
                <span className="text-right tabular-nums">
                  {g.newContracts}
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      {data.revenuePerOrganization.length > 0 ? (
        <Card className="border-white/10 bg-white/5">
          <CardContent className="space-y-3 p-4">
            <h2 className="text-base font-semibold">Receita por organização</h2>
            <ul className="divide-y divide-white/10 text-sm">
              {data.revenuePerOrganization.map((row, i) => (
                <li
                  key={`${row.organizationId}-${i}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                >
                  <span className="min-w-0 break-words">
                    <Link
                      href={`/dashboard/saas/organizacoes/${row.organizationId}`}
                      className="font-medium text-cyan-300 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
                    >
                      {row.organizationName}
                    </Link>{" "}
                    <span className="text-navy-100/60">
                      · {packageLabels[row.packageCode]} ·{" "}
                      {STATUS_LABEL[row.status] ?? row.status}
                    </span>
                  </span>
                  <span className="flex items-center gap-2 tabular-nums">
                    {row.simulated ? (
                      <Badge variant="warning" size="sm">
                        Simulado
                      </Badge>
                    ) : null}
                    {brl(row.monthlyCents)}/mês
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
