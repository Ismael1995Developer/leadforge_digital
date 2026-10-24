"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { MONTHS, monthLabel } from "@backend/lib/campanhas/constants";
import { fetchPlanejamentoStatus } from "@backend/lib/planejamento-editorial/client";
import { resolveContentQuotas } from "@backend/lib/planejamento-editorial/quota-resolution";
import { NETWORKS } from "@backend/lib/calendario-editorial/types";
import type {
  ContentQuotas,
  PeriodoContratoAnswers,
} from "@backend/lib/planejamento-editorial/types";
import { chipButtonCls, inputCls, labelCls } from "../formClasses";

interface Step1Props {
  clientId: string;
  value: Partial<PeriodoContratoAnswers>;
  onChange: (value: Partial<PeriodoContratoAnswers>) => void;
}

const CHANNEL_OPTIONS = NETWORKS.filter((n) => n.value !== "EMAIL");

export function Step1PeriodoContrato({
  clientId,
  value,
  onChange,
}: Step1Props) {
  const now = new Date();
  const year = value.year ?? now.getFullYear();
  const month = value.month ?? now.getMonth() + 1;
  const [loading, setLoading] = useState(true);
  const [contractQuotas, setContractQuotas] =
    useState<Partial<ContentQuotas> | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const controller = new AbortController();
    fetchPlanejamentoStatus(clientId, year, month, controller.signal)
      .then((status) => {
        if (!active) return;
        setContractQuotas(status.contractQuotas);
        const { quotas } = resolveContentQuotas(status.contractQuotas, {
          posts: value.quotas?.posts,
          carousels: value.quotas?.carousels,
          reels: value.quotas?.reels,
          stories: value.quotas?.stories,
          storiesMode: value.quotas?.storiesMode,
          storiesPerSequence: value.quotas?.storiesPerSequence,
          postsPerWeek: value.quotas?.postsPerWeek,
        });
        if (quotas) onChange({ year, month, quotas });
      })
      .catch(() => active && setContractQuotas(null))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, year, month]);

  const quotas = value.quotas;
  const channels = value.channels ?? [];

  const setQuota = (patch: Partial<ContentQuotas>) => {
    const merged: ContentQuotas = {
      posts: quotas?.posts ?? 0,
      carousels: quotas?.carousels ?? 0,
      reels: quotas?.reels ?? 0,
      stories: quotas?.stories ?? 0,
      storiesMode: quotas?.storiesMode ?? "individual",
      storiesPerSequence: quotas?.storiesPerSequence,
      postsPerWeek: quotas?.postsPerWeek,
      source: contractQuotas ? "contract" : "manual",
      ...patch,
    };
    onChange({ quotas: merged });
  };

  const toggleChannel = (v: string) => {
    const next = channels.includes(v)
      ? channels.filter((c) => c !== v)
      : [...channels, v];
    onChange({ channels: next });
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls}>Mês</label>
          <select
            value={month}
            onChange={(e) => onChange({ month: Number(e.target.value) })}
            className={inputCls}
          >
            {MONTHS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>Ano</label>
          <input
            type="number"
            value={year}
            onChange={(e) => onChange({ year: Number(e.target.value) })}
            className={inputCls}
          />
        </div>
      </div>

      <div>
        <label className={labelCls}>Canais contratados</label>
        <div className="flex flex-wrap gap-2">
          {CHANNEL_OPTIONS.map((n) => (
            <button
              key={n.value}
              type="button"
              onClick={() => toggleChannel(n.value)}
              className={chipButtonCls(channels.includes(n.value))}
            >
              {n.label}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-white/5 p-4">
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-navy-100/50">
            <Loader2 className="h-4 w-4 animate-spin" />
            Buscando quantidades contratadas...
          </div>
        ) : contractQuotas ? (
          <p className="mb-3 text-xs text-emerald-300">
            Quantidades encontradas no contrato ativo — confira e ajuste se
            precisar.
          </p>
        ) : (
          <p className="mb-3 text-xs text-amber-300">
            Não encontramos um contrato com quantidades configuradas para{" "}
            {monthLabel(month)}/{year}. Preencha manualmente abaixo.
          </p>
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div>
            <label className={labelCls}>Posts (feed)</label>
            <input
              type="number"
              min={0}
              value={quotas?.posts ?? ""}
              onChange={(e) => setQuota({ posts: Number(e.target.value) })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Carrosséis</label>
            <input
              type="number"
              min={0}
              value={quotas?.carousels ?? ""}
              onChange={(e) => setQuota({ carousels: Number(e.target.value) })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Reels</label>
            <input
              type="number"
              min={0}
              value={quotas?.reels ?? ""}
              onChange={(e) => setQuota({ reels: Number(e.target.value) })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Stories</label>
            <input
              type="number"
              min={0}
              value={quotas?.stories ?? ""}
              onChange={(e) => setQuota({ stories: Number(e.target.value) })}
              className={inputCls}
            />
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div>
            <label className={labelCls}>Stories são</label>
            <select
              value={quotas?.storiesMode ?? "individual"}
              onChange={(e) =>
                setQuota({
                  storiesMode: e.target.value as ContentQuotas["storiesMode"],
                })
              }
              className={inputCls}
            >
              <option value="individual">Individuais</option>
              <option value="sequence">Em sequência</option>
            </select>
          </div>
          {quotas?.storiesMode === "sequence" && (
            <div>
              <label className={labelCls}>Telas por sequência</label>
              <input
                type="number"
                min={1}
                value={quotas?.storiesPerSequence ?? ""}
                onChange={(e) =>
                  setQuota({ storiesPerSequence: Number(e.target.value) })
                }
                className={inputCls}
              />
            </div>
          )}
          <div>
            <label className={labelCls}>
              Publicações por semana (opcional)
            </label>
            <input
              type="number"
              min={0}
              value={quotas?.postsPerWeek ?? ""}
              onChange={(e) =>
                setQuota({ postsPerWeek: Number(e.target.value) || undefined })
              }
              className={inputCls}
            />
          </div>
        </div>
      </div>

      <div>
        <label className={labelCls}>Observações comerciais (opcional)</label>
        <textarea
          value={value.notes ?? ""}
          onChange={(e) => onChange({ notes: e.target.value })}
          rows={2}
          className={`${inputCls} resize-none`}
        />
      </div>
    </div>
  );
}
