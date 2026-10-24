"use client";

import { useEffect } from "react";
import { MONTHS } from "@backend/lib/campanhas/constants";
import { NETWORKS } from "@backend/lib/calendario-editorial/types";
import type { ManualPeriodoAnswers } from "@backend/lib/planejamento-editorial/manual-types";
import { chipButtonCls, inputCls, labelCls } from "../formClasses";

interface Step1Props {
  value: Partial<ManualPeriodoAnswers>;
  onChange: (value: Partial<ManualPeriodoAnswers>) => void;
}

const TIMEZONES = [
  "America/Sao_Paulo",
  "America/Manaus",
  "America/Rio_Branco",
  "America/Noronha",
];

const CHANNEL_OPTIONS = NETWORKS.filter((n) => n.value !== "EMAIL");

function firstAndLastDayOf(
  year: number,
  month: number,
): { start: string; end: string } {
  const start = `${year}-${String(month).padStart(2, "0")}-01`;
  const lastDay = new Date(year, month, 0).getDate();
  const end = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  return { start, end };
}

export function Step1Periodo({ value, onChange }: Step1Props) {
  const channels = value.channels ?? [];

  useEffect(() => {
    if (value.year && value.month && !value.periodStart && !value.periodEnd) {
      const { start, end } = firstAndLastDayOf(value.year, value.month);
      onChange({
        year: value.year,
        month: value.month,
        periodStart: start,
        periodEnd: end,
        timezone: value.timezone ?? "America/Sao_Paulo",
      });
    }
  }, [
    onChange,
    value.month,
    value.periodEnd,
    value.periodStart,
    value.timezone,
    value.year,
  ]);

  const setMonthYear = (year: number, month: number) => {
    const { start, end } = firstAndLastDayOf(year, month);
    onChange({
      year,
      month,
      periodStart: value.periodStart ?? start,
      periodEnd: value.periodEnd ?? end,
    });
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
            value={value.month ?? ""}
            onChange={(e) =>
              setMonthYear(
                value.year ?? new Date().getFullYear(),
                Number(e.target.value),
              )
            }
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
            value={value.year ?? ""}
            onChange={(e) =>
              setMonthYear(Number(e.target.value), value.month ?? 1)
            }
            className={inputCls}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls}>Data inicial</label>
          <input
            type="date"
            value={value.periodStart ?? ""}
            onChange={(e) => onChange({ periodStart: e.target.value })}
            className={inputCls}
          />
        </div>
        <div>
          <label className={labelCls}>Data final</label>
          <input
            type="date"
            value={value.periodEnd ?? ""}
            onChange={(e) => onChange({ periodEnd: e.target.value })}
            className={inputCls}
          />
        </div>
      </div>

      <div>
        <label className={labelCls}>Canais que vão receber conteúdo</label>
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

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls}>Fuso horário</label>
          <select
            value={value.timezone ?? "America/Sao_Paulo"}
            onChange={(e) => onChange({ timezone: e.target.value })}
            className={inputCls}
          >
            {TIMEZONES.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>
            Frequência semanal desejada (opcional)
          </label>
          <input
            type="number"
            min={0}
            value={value.weeklyFrequency ?? ""}
            onChange={(e) =>
              onChange({ weeklyFrequency: Number(e.target.value) || undefined })
            }
            className={inputCls}
          />
        </div>
      </div>
    </div>
  );
}
