"use client";

import type { PreferenciasAnswers } from "@backend/lib/planejamento-editorial/types";
import { checkboxCls, chipButtonCls, inputCls, labelCls } from "../formClasses";

interface Step5Props {
  value: Partial<PreferenciasAnswers>;
  onChange: (value: Partial<PreferenciasAnswers>) => void;
}

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

export function Step5PreferenciasCalendario({ value, onChange }: Step5Props) {
  const preferredWeekdays = value.preferredWeekdays ?? [];
  const avoidedWeekdays = value.avoidedWeekdays ?? [];
  const preferredTimes = value.preferredTimes ?? [];

  const togglePreferredWeekday = (d: number) => {
    const next = preferredWeekdays.includes(d)
      ? preferredWeekdays.filter((x) => x !== d)
      : [...preferredWeekdays, d];
    onChange({
      preferredWeekdays: next,
      avoidedWeekdays: avoidedWeekdays.filter((x) => x !== d),
    });
  };

  const toggleAvoidedWeekday = (d: number) => {
    const next = avoidedWeekdays.includes(d)
      ? avoidedWeekdays.filter((x) => x !== d)
      : [...avoidedWeekdays, d];
    onChange({
      avoidedWeekdays: next,
      preferredWeekdays: preferredWeekdays.filter((x) => x !== d),
    });
  };

  const addTime = (time: string) => {
    if (!time || preferredTimes.includes(time)) return;
    onChange({ preferredTimes: [...preferredTimes, time].sort() });
  };

  const removeTime = (time: string) => {
    onChange({ preferredTimes: preferredTimes.filter((t) => t !== time) });
  };

  const reservedDates = value.reservedDates ?? [];
  const addReservedDate = (date: string) => {
    if (!date || reservedDates.includes(date)) return;
    onChange({ reservedDates: [...reservedDates, date].sort() });
  };
  const removeReservedDate = (date: string) => {
    onChange({ reservedDates: reservedDates.filter((d) => d !== date) });
  };

  return (
    <div className="space-y-5">
      <div>
        <label className={labelCls}>Dias da semana preferidos</label>
        <div className="flex flex-wrap gap-2">
          {WEEKDAYS.map((w, i) => (
            <button
              key={`pref-${i}`}
              type="button"
              onClick={() => togglePreferredWeekday(i)}
              className={chipButtonCls(preferredWeekdays.includes(i))}
            >
              {w}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className={labelCls}>Dias a evitar</label>
        <div className="flex flex-wrap gap-2">
          {WEEKDAYS.map((w, i) => (
            <button
              key={`avoid-${i}`}
              type="button"
              onClick={() => toggleAvoidedWeekday(i)}
              className={chipButtonCls(avoidedWeekdays.includes(i))}
            >
              {w}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className={labelCls}>Horários preferidos</label>
        <div className="mb-2 flex flex-wrap gap-2">
          {preferredTimes.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => removeTime(t)}
              className={chipButtonCls(true)}
              title="Remover"
            >
              {t} ×
            </button>
          ))}
        </div>
        <input
          type="time"
          className={inputCls}
          onChange={(e) => {
            addTime(e.target.value);
            e.target.value = "";
          }}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className={labelCls}>
            Intervalo mínimo entre publicações (dias)
          </label>
          <input
            type="number"
            min={0}
            value={value.minIntervalDays ?? ""}
            onChange={(e) =>
              onChange({ minIntervalDays: Number(e.target.value) || undefined })
            }
            className={inputCls}
          />
        </div>
        <div />

        <div>
          <label className={labelCls}>
            Prazo de aprovação do cliente (dias antes)
          </label>
          <input
            type="number"
            min={0}
            value={value.clientApprovalLeadDays ?? ""}
            onChange={(e) =>
              onChange({
                clientApprovalLeadDays: Number(e.target.value) || undefined,
              })
            }
            className={inputCls}
          />
        </div>
        <div>
          <label className={labelCls}>
            Prazo de entrega da arte (dias antes)
          </label>
          <input
            type="number"
            min={0}
            value={value.artDeliveryLeadDays ?? ""}
            onChange={(e) =>
              onChange({
                artDeliveryLeadDays: Number(e.target.value) || undefined,
              })
            }
            className={inputCls}
          />
        </div>
      </div>

      <label className="flex cursor-pointer items-center gap-2 text-sm text-white">
        <input
          type="checkbox"
          checked={value.allowPostAndStorySameDay ?? true}
          onChange={(e) =>
            onChange({ allowPostAndStorySameDay: e.target.checked })
          }
          className={checkboxCls}
        />
        Pode haver Post e Story no mesmo dia
      </label>
      <label className="flex cursor-pointer items-center gap-2 text-sm text-white">
        <input
          type="checkbox"
          checked={value.allowReelAndPostSameDay ?? true}
          onChange={(e) =>
            onChange({ allowReelAndPostSameDay: e.target.checked })
          }
          className={checkboxCls}
        />
        Pode haver Reel e Post no mesmo dia
      </label>
      <label className="flex cursor-pointer items-center gap-2 text-sm text-white">
        <input
          type="checkbox"
          checked={value.evenDistribution ?? true}
          onChange={(e) => onChange({ evenDistribution: e.target.checked })}
          className={checkboxCls}
        />
        Distribuir o conteúdo uniformemente durante o mês
      </label>

      <div>
        <label className={labelCls}>Datas já reservadas (não usar)</label>
        <div className="mb-2 flex flex-wrap gap-2">
          {reservedDates.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => removeReservedDate(d)}
              className={chipButtonCls(true)}
              title="Remover"
            >
              {d} ×
            </button>
          ))}
        </div>
        <input
          type="date"
          className={inputCls}
          onChange={(e) => {
            addReservedDate(e.target.value);
            e.target.value = "";
          }}
        />
      </div>
    </div>
  );
}
