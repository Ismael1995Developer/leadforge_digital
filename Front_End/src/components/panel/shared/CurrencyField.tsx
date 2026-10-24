"use client";

import { forwardRef } from "react";
import {
  Controller,
  type Control,
  type FieldValues,
  type Path,
} from "react-hook-form";
import { formatCurrencyInput } from "@backend/lib/currency";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

interface CurrencyInputProps {
  id?: string;
  value: string;
  onChange: (masked: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  className?: string;
}

/**
 * Input de moeda controlado (R$ com máscara progressiva pt-BR). Usar direto
 * em formulários que não usam react-hook-form (`value`/`onChange` comuns);
 * formulários com `useForm` devem usar `CurrencyField` abaixo em vez deste.
 */
export const CurrencyInput = forwardRef<HTMLInputElement, CurrencyInputProps>(
  ({ id, value, onChange, onBlur, placeholder = "0,00", className }, ref) => (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-navy-100/40">
        R$
      </span>
      <input
        ref={ref}
        id={id}
        type="text"
        inputMode="decimal"
        placeholder={placeholder}
        className={`${inputCls} pl-9 ${className ?? ""}`}
        value={value}
        onChange={(e) => onChange(formatCurrencyInput(e.target.value))}
        onBlur={onBlur}
      />
    </div>
  ),
);
CurrencyInput.displayName = "CurrencyInput";

interface CurrencyFieldProps<TFieldValues extends FieldValues> {
  control: Control<TFieldValues>;
  name: Path<TFieldValues>;
  id?: string;
  label?: string;
  error?: string;
  required?: boolean;
  placeholder?: string;
}

/**
 * Campo de moeda ligado ao react-hook-form via `Controller` — evita o bug de
 * `register(name, { onChange })` commitar o valor cru (sem máscara) no
 * estado interno do RHF antes do onChange rodar, o que salvava o valor 100x
 * maior que o digitado. Reproduz o mesmo label/erro/estilo já usado nos
 * formulários do painel.
 */
export function CurrencyField<TFieldValues extends FieldValues>({
  control,
  name,
  id,
  label,
  error,
  required,
  placeholder,
}: CurrencyFieldProps<TFieldValues>) {
  const fieldId = id ?? name;
  return (
    <div>
      {label && (
        <label className={labelCls} htmlFor={fieldId}>
          {label}
          {required ? " *" : ""}
        </label>
      )}
      <Controller
        name={name}
        control={control}
        render={({ field }) => (
          <CurrencyInput
            ref={field.ref}
            id={fieldId}
            value={field.value ?? ""}
            onChange={field.onChange}
            onBlur={field.onBlur}
            placeholder={placeholder}
          />
        )}
      />
      {error && <p className="mt-1 text-xs text-red-400">{error}</p>}
    </div>
  );
}
