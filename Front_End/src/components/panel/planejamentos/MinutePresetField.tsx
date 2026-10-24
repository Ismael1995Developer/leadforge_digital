"use client";

/**
 * Campo de tempo com presets da configuração + "Personalizado".
 *
 * Os presets vêm do servidor (`PricingSettings`) já em minutos; quem vê,
 * vê "2h, 3h, 4h". "Personalizado" aceita horas com fração ("1,5"). Mesma
 * formatação da triagem (`toMinutePresets`), sem recalcular nada de negócio.
 */

import { useId } from "react";
import { toMinutePresets } from "@backend/lib/tickets/triage";

const CUSTOM = "custom";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-1 focus:ring-emerald-400/40";

/** "1,5" / "1.5" → 90. `null` quando não é um número positivo. */
export function hoursTextToMinutes(text: string): number | null {
  const n = Number(text.replace(",", ".").trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 60);
}

export function MinutePresetField({
  label,
  presetMinutes,
  value,
  onChange,
  hint,
  error,
}: {
  label: string;
  presetMinutes: number[];
  /** Minutos escolhidos; `null` enquanto o personalizado está inválido. */
  value: { minutes: number | null; custom: boolean; customText: string };
  onChange: (next: {
    minutes: number | null;
    custom: boolean;
    customText: string;
  }) => void;
  hint?: string;
  error?: string | null;
}) {
  const id = useId();
  const presets = toMinutePresets(presetMinutes);
  const selectValue = value.custom
    ? CUSTOM
    : value.minutes != null
      ? String(value.minutes)
      : "";

  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1 block text-xs font-medium text-navy-100/60"
      >
        {label}
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <select
          id={id}
          className={inputCls}
          value={selectValue}
          onChange={(e) => {
            if (e.target.value === CUSTOM) {
              onChange({
                custom: true,
                customText: value.customText,
                minutes: hoursTextToMinutes(value.customText),
              });
            } else {
              onChange({
                custom: false,
                customText: value.customText,
                minutes: Number(e.target.value),
              });
            }
          }}
        >
          {presets.map((p) => (
            <option key={p.minutes} value={p.minutes}>
              {p.label}
            </option>
          ))}
          <option value={CUSTOM}>Personalizado</option>
        </select>
        {value.custom && (
          <input
            aria-label={`${label} (horas)`}
            inputMode="decimal"
            className={inputCls}
            placeholder="Horas, ex.: 1,5"
            value={value.customText}
            onChange={(e) =>
              onChange({
                custom: true,
                customText: e.target.value,
                minutes: hoursTextToMinutes(e.target.value),
              })
            }
          />
        )}
      </div>
      {error ? (
        <p className="mt-1 text-[11px] text-red-300">{error}</p>
      ) : hint ? (
        <p className="mt-1 text-[11px] text-navy-100/40">{hint}</p>
      ) : null}
    </div>
  );
}
