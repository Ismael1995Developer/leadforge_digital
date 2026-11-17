"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@frontend/components/ui/Card";
import type { GrowthResultsDTO } from "@backend/lib/saas-referral/results";

const brl = (cents: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    cents / 100,
  );
const pct = (ratio: number) =>
  `${(ratio * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

const PRODUCT_LABEL: Record<string, string> = {
  leadforge_flow: "LeadForge Flow",
  erp_juridico: "LegisPro",
};
const REASON_LABEL: Record<string, string> = {
  SELF_REFERRAL: "autoindicação",
  SAME_ORGANIZATION: "mesma organização",
  CODE_INACTIVE: "código desativado",
  PROGRAM_INACTIVE: "programa desativado",
  RATE_LIMITED: "excesso por código",
  REFERRER_LIMIT: "teto por quem indica",
};
const WINDOWS = [7, 30, 90] as const;

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <Card className="border-white/10 bg-white/5">
      <CardContent className="p-4">
        <p className="text-2xl font-semibold">{value}</p>
        <p className="text-sm text-navy-100/70">{label}</p>
        {hint ? <p className="mt-1 text-xs text-navy-100/50">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

function Bar({ value, max }: { value: number; max: number }) {
  const width = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-2 w-full rounded bg-white/10" aria-hidden="true">
      <div
        className="h-2 rounded bg-cyan-400"
        style={{ width: value > 0 ? `${width}%` : 0 }}
      />
    </div>
  );
}

/**
 * Visão geral e Resultados de Crescimento (Feature-038.5). Os números são
 * agregados no servidor (`growthResults`); a tela só mostra. `variant`:
 * `geral` = os cartões do período; `resultados` = funil, custo, códigos, cupons
 * e anúncios.
 */
export function SaasCrescimentoResultados({
  variant,
}: {
  variant: "geral" | "resultados";
}) {
  const [days, setDays] = useState<(typeof WINDOWS)[number]>(30);
  const [data, setData] = useState<GrowthResultsDTO | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/painel/saas/indicacoes/resultados?dias=${days}`,
      );
      if (!res.ok) throw new Error("api");
      setData((await res.json()) as GrowthResultsDTO);
      setError(false);
    } catch {
      setError(true);
    }
  }, [days]);

  useEffect(() => {
    void load();
  }, [load]);

  const picker = (
    <div className="flex items-center gap-2 text-sm">
      <label htmlFor="cresc-janela">Período</label>
      <select
        id="cresc-janela"
        value={days}
        onChange={(e) =>
          setDays(Number(e.target.value) as (typeof WINDOWS)[number])
        }
        className="rounded-md border border-white/20 bg-white/10 px-2 py-1"
      >
        {WINDOWS.map((w) => (
          <option key={w} value={w}>
            Últimos {w} dias
          </option>
        ))}
      </select>
    </div>
  );

  if (error) {
    return (
      <p role="alert" className="text-sm text-orange-200">
        Não foi possível carregar os resultados.
      </p>
    );
  }
  if (!data) {
    return (
      <p role="status" className="text-sm">
        Carregando…
      </p>
    );
  }

  const signups = data.funnel.reduce((n, f) => n + f.signups, 0);
  const paid = data.funnel.reduce((n, f) => n + f.paid, 0);
  const approved = data.funnel.reduce((n, f) => n + f.approved, 0);
  const canceled = data.funnel.reduce((n, f) => n + f.canceled, 0);
  const rejected = data.funnel.reduce((n, f) => n + f.rejected, 0);

  if (variant === "geral") {
    return (
      <section aria-labelledby="cresc-geral" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="cresc-geral" className="text-lg font-semibold">
            Visão geral
          </h2>
          {picker}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Acessos ao link de indicação"
            value={String(data.clicks)}
          />
          <Stat label="Cadastros indicados" value={String(signups)} />
          <Stat label="Indicações aprovadas" value={String(approved)} />
          <Stat
            label="Taxa de aprovação"
            value={pct(signups > 0 ? approved / signups : 0)}
            hint="aprovadas sobre cadastros"
          />
          <Stat
            label="Crédito emitido"
            value={brl(data.rewards.creditIssuedCents)}
            hint={`ainda disponível: ${brl(data.rewards.creditOutstandingCents)}`}
          />
          <Stat
            label="Comissões a pagar"
            value={brl(data.rewards.commissionsAvailableCents)}
            hint={`já pagas: ${brl(data.rewards.commissionsPaidCents)}`}
          />
          <Stat
            label="Impressões de anúncios"
            value={String(data.announcements.impressions)}
            hint={`${data.announcements.clicks} cliques (${pct(data.announcements.ctr)})`}
          />
          <Stat
            label="Cupons resgatados"
            value={String(data.coupons.reduce((n, c) => n + c.redemptions, 0))}
          />
        </div>
      </section>
    );
  }

  const max = Math.max(1, data.clicks, signups);
  return (
    <section aria-labelledby="cresc-res" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="cresc-res" className="text-lg font-semibold">
          Resultados
        </h2>
        {picker}
      </div>

      <div className="space-y-3">
        <h3 className="font-medium">Funil de indicação</h3>
        <ul className="space-y-2 text-sm">
          {[
            ["Acessos ao link", data.clicks],
            ["Cadastros indicados", signups],
            ["Pagaram", paid],
            ["Aprovadas", approved],
          ].map(([label, value]) => (
            <li key={label as string} className="space-y-1">
              <div className="flex justify-between">
                <span>{label}</span>
                <span className="font-medium">{value}</span>
              </div>
              <Bar value={value as number} max={max} />
            </li>
          ))}
        </ul>
        <p className="text-xs text-navy-100/60">
          Onde se perde: {canceled} cancelada(s) por estorno e {rejected}{" "}
          recusada(s) pelo antifraude.
        </p>
      </div>

      <div className="space-y-2">
        <h3 className="font-medium">Por produto</h3>
        <div className="overflow-x-auto rounded-lg border border-white/10">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-navy-100/60">
              <tr>
                <th className="px-3 py-2">Produto</th>
                <th className="px-3 py-2">Cadastros</th>
                <th className="px-3 py-2">Pagaram</th>
                <th className="px-3 py-2">Aprovadas</th>
                <th className="px-3 py-2">Canceladas</th>
                <th className="px-3 py-2">Recusadas</th>
              </tr>
            </thead>
            <tbody>
              {data.funnel.map((f) => (
                <tr key={f.productKey} className="border-t border-white/10">
                  <td className="px-3 py-2">
                    {PRODUCT_LABEL[f.productKey] ?? f.productKey}
                  </td>
                  <td className="px-3 py-2">{f.signups}</td>
                  <td className="px-3 py-2">{f.paid}</td>
                  <td className="px-3 py-2">{f.approved}</td>
                  <td className="px-3 py-2">{f.canceled}</td>
                  <td className="px-3 py-2">
                    {f.rejected}
                    {f.rejected > 0
                      ? ` (${Object.entries(f.rejectedByReason)
                          .map(([k, v]) => `${REASON_LABEL[k] ?? k}: ${v}`)
                          .join(", ")})`
                      : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat
          label="Crédito emitido"
          value={brl(data.rewards.creditIssuedCents)}
        />
        <Stat
          label="Crédito devolvido (estornos)"
          value={brl(data.rewards.creditReversedCents)}
        />
        <Stat
          label="Comissões estornadas"
          value={brl(data.rewards.commissionsReversedCents)}
        />
      </div>

      <div className="space-y-2">
        <h3 className="font-medium">Melhores códigos</h3>
        {data.topCodes.length === 0 ? (
          <p className="text-sm text-navy-100/70">
            Nenhum código com cadastro no período.
          </p>
        ) : (
          <ul className="divide-y divide-white/10 rounded-lg border border-white/10 text-sm">
            {data.topCodes.map((c) => (
              <li
                key={c.code}
                className="flex flex-wrap justify-between gap-2 px-3 py-2"
              >
                <span>
                  {c.label} · {c.kind === "AFFILIATE" ? "afiliado" : "cliente"}{" "}
                  <code>{c.code}</code>
                </span>
                <span className="text-navy-100/70">
                  {c.clicks} acessos · {c.signups} cadastros · {c.approved}{" "}
                  aprovadas
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-2">
          <h3 className="font-medium">Cupons mais usados</h3>
          {data.coupons.length === 0 ? (
            <p className="text-sm text-navy-100/70">
              Nenhum resgate no período.
            </p>
          ) : (
            <ul className="divide-y divide-white/10 rounded-lg border border-white/10 text-sm">
              {data.coupons.map((c) => (
                <li key={c.code} className="flex justify-between px-3 py-2">
                  <code>{c.code}</code>
                  <span>{c.redemptions}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="space-y-2">
          <h3 className="font-medium">Anúncios</h3>
          {data.announcements.items.length === 0 ? (
            <p className="text-sm text-navy-100/70">
              Nenhuma impressão no período.
            </p>
          ) : (
            <ul className="divide-y divide-white/10 rounded-lg border border-white/10 text-sm">
              {data.announcements.items.map((a) => (
                <li
                  key={a.id}
                  className="flex flex-wrap justify-between gap-2 px-3 py-2"
                >
                  <span className="min-w-0 truncate">{a.title}</span>
                  <span className="text-navy-100/70">
                    {a.impressions} impressões · {a.clicks} cliques (
                    {pct(a.ctr)})
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
