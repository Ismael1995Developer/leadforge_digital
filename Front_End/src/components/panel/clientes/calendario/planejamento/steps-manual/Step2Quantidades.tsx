"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, PencilLine } from "lucide-react";
import { fetchPlanejamentoStatus } from "@backend/lib/planejamento-editorial/client";
import {
  applyManualQuotaPatch,
  resolveContentQuotas,
} from "@backend/lib/planejamento-editorial/quota-resolution";
import type { ContentQuotas } from "@backend/lib/planejamento-editorial/types";
import { inputCls, labelCls } from "../formClasses";

type ManualQuotas = ContentQuotas & { manuallyAdjusted: boolean };

interface Step2Props {
  clientId: string;
  year: number;
  month: number;
  value: Partial<ManualQuotas>;
  onChange: (value: Partial<ManualQuotas>) => void;
}

export function Step2Quantidades({
  clientId,
  year,
  month,
  value,
  onChange,
}: Step2Props) {
  const [loading, setLoading] = useState(true);
  const [fromContract, setFromContract] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchPlanejamentoStatus(clientId, year, month)
      .then((status) => {
        if (!active) return;
        setFromContract(Boolean(status.contractQuotas));
        const { quotas } = resolveContentQuotas(status.contractQuotas, {
          posts: value.posts,
          carousels: value.carousels,
          reels: value.reels,
          stories: value.stories,
          storiesMode: value.storiesMode,
          storiesPerSequence: value.storiesPerSequence,
          postsPerWeek: value.postsPerWeek,
        });
        if (quotas)
          onChange({
            ...quotas,
            manuallyAdjusted: value.manuallyAdjusted ?? false,
          });
      })
      .catch(() => setFromContract(false))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, year, month]);

  const set = (patch: Partial<ManualQuotas>) =>
    onChange(applyManualQuotaPatch(value, patch, fromContract));

  const optionalNumber = (rawValue: string) =>
    rawValue === "" ? undefined : Number(rawValue);

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-white/10 bg-white/5 p-4">
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-navy-100/50">
            <Loader2 className="h-4 w-4 animate-spin" />
            Buscando quantidades contratadas...
          </div>
        ) : fromContract ? (
          <p className="mb-3 flex items-center gap-2 text-xs text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Quantidades carregadas do contrato ativo.
          </p>
        ) : (
          <p className="mb-3 text-xs text-amber-300">
            Não encontramos um contrato com quantidades configuradas — preencha
            manualmente.
          </p>
        )}

        {value.manuallyAdjusted && (
          <p className="mb-3 flex items-center gap-2 text-xs text-cyan-300">
            <PencilLine className="h-3.5 w-3.5" />
            Ajustado manualmente pelo usuário.
          </p>
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div>
            <label className={labelCls}>Posts estáticos</label>
            <input
              type="number"
              min={0}
              value={value.posts ?? ""}
              onChange={(e) => set({ posts: optionalNumber(e.target.value) })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Carrosséis</label>
            <input
              type="number"
              min={0}
              value={value.carousels ?? ""}
              onChange={(e) =>
                set({ carousels: optionalNumber(e.target.value) })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Reels</label>
            <input
              type="number"
              min={0}
              value={value.reels ?? ""}
              onChange={(e) => set({ reels: optionalNumber(e.target.value) })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Stories</label>
            <input
              type="number"
              min={0}
              value={value.stories ?? ""}
              onChange={(e) => set({ stories: optionalNumber(e.target.value) })}
              className={inputCls}
            />
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div>
            <label className={labelCls}>Stories são</label>
            <select
              value={value.storiesMode ?? "individual"}
              onChange={(e) =>
                set({
                  storiesMode: e.target.value as ManualQuotas["storiesMode"],
                })
              }
              className={inputCls}
            >
              <option value="individual">Individuais</option>
              <option value="sequence">Em sequência</option>
            </select>
          </div>
          {value.storiesMode === "sequence" && (
            <div>
              <label className={labelCls}>Telas por sequência</label>
              <input
                type="number"
                min={1}
                value={value.storiesPerSequence ?? ""}
                onChange={(e) =>
                  set({
                    storiesPerSequence: optionalNumber(e.target.value),
                  })
                }
                className={inputCls}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
