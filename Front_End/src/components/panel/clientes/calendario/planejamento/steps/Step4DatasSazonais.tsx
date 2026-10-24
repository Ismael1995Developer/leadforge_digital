"use client";

import { useEffect, useMemo, useState } from "react";
import {
  getDatasComemorativasDoMes,
  mergeCustomHolidays,
} from "@backend/lib/calendario-editorial/datas-comemorativas";
import { groupSeasonalDates } from "@backend/lib/planejamento-editorial/seasonal-relevance";
import type { ClientSeasonalProfile } from "@backend/lib/planejamento-editorial/seasonal-relevance";
import type {
  DatasSazonaisAnswers,
  EstrategiaAnswers,
  SeasonalDateAction,
  SeasonalDateGroup,
} from "@backend/lib/planejamento-editorial/types";
import { checkboxCls, inputCls, labelCls } from "../formClasses";

interface Step4Props {
  year: number;
  month: number;
  clientProfile: {
    segment?: string | null;
    city?: string | null;
    state?: string | null;
  };
  estrategia: Partial<EstrategiaAnswers>;
  value: Partial<DatasSazonaisAnswers>;
  onChange: (value: Partial<DatasSazonaisAnswers>) => void;
}

const ACTION_OPTIONS: { value: SeasonalDateAction; label: string }[] = [
  { value: "nao_usar", label: "Não usar" },
  { value: "post", label: "Virar post" },
  { value: "reel", label: "Virar reel" },
  { value: "story", label: "Virar story" },
  { value: "sequencia_combinada", label: "Sequência combinada" },
];

const GROUP_LABELS: Record<SeasonalDateGroup, string> = {
  recomendada: "Recomendadas",
  opcional: "Opcionais",
  ignorada: "Ignoradas",
};

export function Step4DatasSazonais({
  year,
  month,
  clientProfile,
  estrategia,
  value,
  onChange,
}: Step4Props) {
  const [customHolidays, setCustomHolidays] = useState<
    { monthDay: string; nome: string }[]
  >([]);

  useEffect(() => {
    fetch("/api/painel/configuracoes/datas-comemorativas")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.holidays && setCustomHolidays(j.holidays))
      .catch(() => {});
  }, []);

  const profile: ClientSeasonalProfile = {
    segment: clientProfile.segment,
    region: estrategia.region,
    city: clientProfile.city,
    state: clientProfile.state,
    targetAudience: estrategia.targetAudience,
    priorityProduct: estrategia.priorityProduct,
    objective: estrategia.primaryObjective,
  };

  const groups = useMemo(() => {
    const builtIn = getDatasComemorativasDoMes(year, month);
    const monthPrefix = String(month).padStart(2, "0");
    const dates = mergeCustomHolidays(
      year,
      builtIn,
      customHolidays.filter((c) => c.monthDay.startsWith(`${monthPrefix}-`)),
    );
    return groupSeasonalDates(dates, profile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, month, customHolidays, JSON.stringify(profile)]);

  const selections = value.selections ?? [];
  const countsTowardQuota = value.countsTowardQuota ?? true;

  const actionFor = (id: string): SeasonalDateAction =>
    selections.find((s) => s.id === id)?.action ?? "nao_usar";

  const setAction = (
    id: string,
    date: string,
    nome: string,
    action: SeasonalDateAction,
  ) => {
    const next = selections.filter((s) => s.id !== id);
    if (action !== "nao_usar") next.push({ id, date, nome, action });
    onChange({ selections: next });
  };

  const allGroups: SeasonalDateGroup[] = [
    "recomendada",
    "opcional",
    "ignorada",
  ];

  return (
    <div className="space-y-5">
      <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-white/5 p-3 text-sm text-white">
        <input
          type="checkbox"
          checked={countsTowardQuota}
          onChange={(e) => onChange({ countsTowardQuota: e.target.checked })}
          className={checkboxCls}
        />
        Conteúdo de data sazonal conta dentro da quantidade contratada
      </label>

      {allGroups.map((group) => {
        const items = groups[group];
        if (items.length === 0) return null;
        return (
          <div key={group}>
            <label className={labelCls}>{GROUP_LABELS[group]}</label>
            <div className="space-y-2">
              {items.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center gap-3 rounded-lg border border-white/10 bg-white/5 p-3"
                >
                  <div className="min-w-[10rem] flex-1">
                    <p className="text-sm text-white">{item.nome}</p>
                    <p className="text-xs text-navy-100/40">{item.date}</p>
                  </div>
                  <select
                    value={actionFor(item.id)}
                    onChange={(e) =>
                      setAction(
                        item.id,
                        item.date,
                        item.nome,
                        e.target.value as SeasonalDateAction,
                      )
                    }
                    className={`${inputCls} w-auto`}
                  >
                    {ACTION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
