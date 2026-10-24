"use client";

import type { ManualDistribuicaoAnswers } from "@backend/lib/planejamento-editorial/manual-types";
import { checkboxCls, chipButtonCls, inputCls, labelCls } from "../formClasses";

interface Step6Props {
  value: Partial<ManualDistribuicaoAnswers>;
  onChange: (value: Partial<ManualDistribuicaoAnswers>) => void;
}

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

function DateListEditor({
  label,
  dates,
  onAdd,
  onRemove,
}: {
  label: string;
  dates: string[];
  onAdd: (date: string) => void;
  onRemove: (date: string) => void;
}) {
  return (
    <div>
      <label className={labelCls}>{label}</label>
      <div className="mb-2 flex flex-wrap gap-2">
        {dates.map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => onRemove(d)}
            className={chipButtonCls(true)}
          >
            {d} ×
          </button>
        ))}
      </div>
      <input
        type="date"
        className={inputCls}
        onChange={(e) => {
          if (e.target.value) onAdd(e.target.value);
          e.target.value = "";
        }}
      />
    </div>
  );
}

export function Step6RegrasDistribuicao({ value, onChange }: Step6Props) {
  const preferredWeekdays = value.preferredWeekdays ?? [];
  const avoidedWeekdays = value.avoidedWeekdays ?? [];
  const preferredTimes = value.preferredTimes ?? [];
  const blockedDates = value.blockedDates ?? [];
  const reservedDates = value.reservedDates ?? [];

  const togglePreferred = (d: number) => {
    const next = preferredWeekdays.includes(d)
      ? preferredWeekdays.filter((x) => x !== d)
      : [...preferredWeekdays, d];
    onChange({
      preferredWeekdays: next,
      avoidedWeekdays: avoidedWeekdays.filter((x) => x !== d),
    });
  };
  const toggleAvoided = (d: number) => {
    const next = avoidedWeekdays.includes(d)
      ? avoidedWeekdays.filter((x) => x !== d)
      : [...avoidedWeekdays, d];
    onChange({
      avoidedWeekdays: next,
      preferredWeekdays: preferredWeekdays.filter((x) => x !== d),
    });
  };
  const addTime = (t: string) => {
    if (!t || preferredTimes.includes(t)) return;
    onChange({ preferredTimes: [...preferredTimes, t].sort() });
  };
  const removeTime = (t: string) =>
    onChange({ preferredTimes: preferredTimes.filter((x) => x !== t) });

  return (
    <div className="space-y-5">
      <div>
        <label className={labelCls}>Dias da semana preferidos</label>
        <div className="flex flex-wrap gap-2">
          {WEEKDAYS.map((w, i) => (
            <button
              key={`p-${i}`}
              type="button"
              onClick={() => togglePreferred(i)}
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
              key={`a-${i}`}
              type="button"
              onClick={() => toggleAvoided(i)}
              className={chipButtonCls(avoidedWeekdays.includes(i))}
            >
              {w}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className={labelCls}>Horários de postagem</label>
        <div className="mb-2 flex flex-wrap gap-2">
          {preferredTimes.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => removeTime(t)}
              className={chipButtonCls(true)}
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

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div>
          <label className={labelCls}>Máximo de publicações/dia</label>
          <input
            type="number"
            min={1}
            value={value.maxPerDay ?? 1}
            onChange={(e) =>
              onChange({ maxPerDay: Number(e.target.value) || 1 })
            }
            className={inputCls}
          />
        </div>
        <div>
          <label className={labelCls}>Intervalo mín. entre Posts (dias)</label>
          <input
            type="number"
            min={0}
            value={value.minIntervalPostsDays ?? 0}
            onChange={(e) =>
              onChange({ minIntervalPostsDays: Number(e.target.value) })
            }
            className={inputCls}
          />
        </div>
        <div>
          <label className={labelCls}>Intervalo mín. entre Reels (dias)</label>
          <input
            type="number"
            min={0}
            value={value.minIntervalReelsDays ?? 0}
            onChange={(e) =>
              onChange({ minIntervalReelsDays: Number(e.target.value) })
            }
            className={inputCls}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls}>Prazo para aprovação (dias antes)</label>
          <input
            type="number"
            min={0}
            value={value.approvalLeadDays ?? ""}
            onChange={(e) =>
              onChange({
                approvalLeadDays: Number(e.target.value) || undefined,
              })
            }
            className={inputCls}
          />
        </div>
        <div>
          <label className={labelCls}>
            Prazo para produção da arte (dias antes)
          </label>
          <input
            type="number"
            min={0}
            value={value.productionLeadDays ?? ""}
            onChange={(e) =>
              onChange({
                productionLeadDays: Number(e.target.value) || undefined,
              })
            }
            className={inputCls}
          />
        </div>
      </div>

      <label className="flex cursor-pointer items-center gap-2 text-sm text-white">
        <input
          type="checkbox"
          checked={value.allowStoryWithPost ?? true}
          onChange={(e) => onChange({ allowStoryWithPost: e.target.checked })}
          className={checkboxCls}
        />
        Story pode ser publicado no mesmo dia de um Post
      </label>
      <label className="flex cursor-pointer items-center gap-2 text-sm text-white">
        <input
          type="checkbox"
          checked={value.allowReelWithPost ?? true}
          onChange={(e) => onChange({ allowReelWithPost: e.target.checked })}
          className={checkboxCls}
        />
        Reel pode ser publicado no mesmo dia de um Post
      </label>
      <label className="flex cursor-pointer items-center gap-2 text-sm text-white">
        <input
          type="checkbox"
          checked={value.evenDistribution ?? true}
          onChange={(e) => onChange({ evenDistribution: e.target.checked })}
          className={checkboxCls}
        />
        Distribuir os conteúdos uniformemente
      </label>
      <label className="flex cursor-pointer items-center gap-2 text-sm text-white">
        <input
          type="checkbox"
          checked={value.allowWeekends ?? false}
          onChange={(e) => onChange({ allowWeekends: e.target.checked })}
          className={checkboxCls}
        />
        Finais de semana podem receber publicações
      </label>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <DateListEditor
          label="Datas bloqueadas"
          dates={blockedDates}
          onAdd={(d) => onChange({ blockedDates: [...blockedDates, d].sort() })}
          onRemove={(d) =>
            onChange({ blockedDates: blockedDates.filter((x) => x !== d) })
          }
        />
        <DateListEditor
          label="Datas já reservadas"
          dates={reservedDates}
          onAdd={(d) =>
            onChange({ reservedDates: [...reservedDates, d].sort() })
          }
          onRemove={(d) =>
            onChange({ reservedDates: reservedDates.filter((x) => x !== d) })
          }
        />
      </div>
    </div>
  );
}
