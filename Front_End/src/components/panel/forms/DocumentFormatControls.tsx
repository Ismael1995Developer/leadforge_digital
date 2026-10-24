"use client";

import { useState } from "react";
import { Type, RotateCcw, ChevronDown, ChevronUp } from "lucide-react";
import {
  ALIGN_OPTIONS,
  DEFAULT_FORMAT,
  FONT_OPTIONS,
  type DocumentFormatOptions,
} from "@backend/lib/documentos/format-options";

/**
 * Bloco reusável de controles de formatação para geradores de PDF do painel.
 * Tema dark (LeadForge). Pai controla persistência via load/saveFormatOptions.
 */
export function DocumentFormatControls({
  value,
  onChange,
  defaultOpen = false,
  accent = "cyan",
}: {
  value: DocumentFormatOptions;
  onChange: (next: DocumentFormatOptions) => void;
  defaultOpen?: boolean;
  accent?: "cyan" | "orange";
}) {
  const [open, setOpen] = useState(defaultOpen);

  const accentText = accent === "orange" ? "text-orange-300" : "text-cyan-300";
  const accentRing =
    accent === "orange" ? "focus:ring-orange-400/40" : "focus:ring-cyan-400/40";

  const set = <K extends keyof DocumentFormatOptions>(
    key: K,
    v: DocumentFormatOptions[K],
  ) => onChange({ ...value, [key]: v });

  const reset = () => onChange(DEFAULT_FORMAT);

  const inputClass = `w-full rounded-md border border-white/10 bg-navy-950/40 px-2.5 py-1.5 text-sm text-white focus:outline-none focus:ring-2 ${accentRing}`;

  return (
    <div className="rounded-xl border border-white/10 bg-white/5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between px-4 py-3 text-left"
      >
        <span className="inline-flex items-center gap-2 text-sm font-medium text-white">
          <Type className={`h-4 w-4 ${accentText}`} />
          Formatação do PDF
        </span>
        {open ? (
          <ChevronUp className="h-4 w-4 text-navy-100/40" />
        ) : (
          <ChevronDown className="h-4 w-4 text-navy-100/40" />
        )}
      </button>

      {open && (
        <div className="space-y-4 border-t border-white/10 px-4 pb-4">
          <div className="grid grid-cols-1 gap-3 pt-3 sm:grid-cols-2">
            <Field label="Fonte">
              <select
                value={value.fontFamily}
                onChange={(e) =>
                  set(
                    "fontFamily",
                    e.target.value as DocumentFormatOptions["fontFamily"],
                  )
                }
                className={inputClass}
              >
                {FONT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value} className="bg-navy-900">
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Alinhamento">
              <select
                value={value.textAlign}
                onChange={(e) =>
                  set(
                    "textAlign",
                    e.target.value as DocumentFormatOptions["textAlign"],
                  )
                }
                className={inputClass}
              >
                {ALIGN_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value} className="bg-navy-900">
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <NumberField
              label="Corpo (pt)"
              min={6}
              max={18}
              step={0.5}
              value={value.bodyFontSize}
              onChange={(v) => set("bodyFontSize", v)}
              inputClass={inputClass}
            />
            <NumberField
              label="Título (pt)"
              min={10}
              max={28}
              step={0.5}
              value={value.titleFontSize}
              onChange={(v) => set("titleFontSize", v)}
              inputClass={inputClass}
            />
            <NumberField
              label="Entre linhas"
              min={1}
              max={2.5}
              step={0.05}
              value={value.lineHeight}
              onChange={(v) => set("lineHeight", v)}
              inputClass={inputClass}
            />
            <NumberField
              label="Entre parágrafos"
              min={0}
              max={3}
              step={0.25}
              value={value.paragraphSpacing}
              onChange={(v) => set("paragraphSpacing", v)}
              inputClass={inputClass}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <NumberField
              label="Margem lateral (pt)"
              min={24}
              max={120}
              step={2}
              value={value.sideMargin}
              onChange={(v) => set("sideMargin", v)}
              inputClass={inputClass}
            />
            <NumberField
              label="Recuo 1ª linha (pt)"
              min={0}
              max={60}
              step={2}
              value={value.firstLineIndent}
              onChange={(v) => set("firstLineIndent", v)}
              inputClass={inputClass}
            />
          </div>

          <label className="inline-flex items-center gap-2 text-sm text-navy-100/70">
            <input
              type="checkbox"
              checked={value.boldTitle}
              onChange={(e) => set("boldTitle", e.target.checked)}
              className="rounded border-white/20 bg-navy-950/40"
            />
            Título em negrito
          </label>

          <div className="flex justify-end border-t border-white/10 pt-2">
            <button
              type="button"
              onClick={reset}
              className="inline-flex items-center gap-1.5 text-xs text-navy-100/50 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restaurar padrão
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-navy-100/50">{label}</span>
      {children}
    </label>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  step,
  onChange,
  inputClass,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  inputClass: string;
}) {
  return (
    <Field label={label}>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
        }}
        className={inputClass}
      />
    </Field>
  );
}
