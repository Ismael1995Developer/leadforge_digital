"use client";

import { useState } from "react";
import { Loader2, MapPin } from "lucide-react";
import { cepDigits, fetchAddressByCep, formatCep } from "@backend/lib/cep";

export interface AddressValues {
  cep?: string;
  endereco?: string;
  numero?: string;
  complemento?: string;
  bairro?: string;
  cidade?: string;
  estado?: string;
}

interface AddressFieldsetProps {
  values: AddressValues;
  onChange: (key: keyof AddressValues, value: string) => void;
  /** Cor de destaque do foco (cyan: Solar; orange: Marketing; emerald: MyFamily). */
  accent?: "cyan" | "orange" | "emerald";
  title?: string;
  /** Mensagens de erro por campo (ex.: de validação Zod) — opcional. */
  errors?: Partial<Record<keyof AddressValues, string>>;
}

/**
 * Bloco de endereço com autocomplete por CEP (ViaCEP). Reusável em qualquer
 * formulário do painel — basta passar `values` (do estado local) e `onChange`.
 * Os campos são gravados sob os nomes: cep, endereco, numero, complemento,
 * bairro, cidade, estado.
 */
export function AddressFieldset({
  values,
  onChange,
  accent = "cyan",
  title = "Endereço",
  errors,
}: AddressFieldsetProps) {
  const [searching, setSearching] = useState(false);
  const [notFound, setNotFound] = useState(false);

  const ring =
    accent === "cyan"
      ? "focus:border-cyan-400/60 focus:ring-cyan-400/40"
      : accent === "emerald"
        ? "focus:border-emerald-400/60 focus:ring-emerald-400/40"
        : "focus:border-orange-400/60 focus:ring-orange-400/40";
  const inputCls = `w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:outline-none focus:ring-1 ${ring}`;
  const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

  const handleCepChange = async (raw: string) => {
    const digits = cepDigits(raw);
    onChange("cep", formatCep(raw));
    setNotFound(false);
    if (digits.length !== 8) return;

    setSearching(true);
    const addr = await fetchAddressByCep(digits);
    setSearching(false);

    if (!addr) {
      setNotFound(true);
      return;
    }
    if (addr.address) onChange("endereco", addr.address);
    if (addr.neighborhood) onChange("bairro", addr.neighborhood);
    if (addr.city) onChange("cidade", addr.city);
    if (addr.state) onChange("estado", addr.state);
  };

  return (
    <div>
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
        <MapPin className="h-3 w-3" />
        {title}
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
        {/* CEP */}
        <div className="sm:col-span-2">
          <label className={labelCls}>CEP</label>
          <div className="relative">
            <input
              className={inputCls}
              placeholder="00000-000"
              value={values.cep ?? ""}
              maxLength={9}
              onChange={(e) => handleCepChange(e.target.value)}
            />
            {searching && (
              <Loader2 className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-navy-100/50" />
            )}
          </div>
          {notFound && (
            <p className="mt-1 text-[11px] text-orange-300/80">
              CEP não encontrado — preencha manualmente.
            </p>
          )}
          {errors?.cep && (
            <p className="mt-1 text-[11px] text-red-400">{errors.cep}</p>
          )}
        </div>
        {/* Endereço */}
        <div className="sm:col-span-4">
          <label className={labelCls}>Endereço</label>
          <input
            className={inputCls}
            placeholder="Rua, avenida, etc."
            value={values.endereco ?? ""}
            onChange={(e) => onChange("endereco", e.target.value)}
          />
          {errors?.endereco && (
            <p className="mt-1 text-[11px] text-red-400">{errors.endereco}</p>
          )}
        </div>
        {/* Número */}
        <div className="sm:col-span-2">
          <label className={labelCls}>Número</label>
          <input
            className={inputCls}
            placeholder="123"
            value={values.numero ?? ""}
            onChange={(e) => onChange("numero", e.target.value)}
          />
          {errors?.numero && (
            <p className="mt-1 text-[11px] text-red-400">{errors.numero}</p>
          )}
        </div>
        {/* Complemento */}
        <div className="sm:col-span-4">
          <label className={labelCls}>Complemento</label>
          <input
            className={inputCls}
            placeholder="Apto, sala, ponto de referência..."
            value={values.complemento ?? ""}
            onChange={(e) => onChange("complemento", e.target.value)}
          />
        </div>
        {/* Bairro */}
        <div className="sm:col-span-2">
          <label className={labelCls}>Bairro</label>
          <input
            className={inputCls}
            value={values.bairro ?? ""}
            onChange={(e) => onChange("bairro", e.target.value)}
          />
          {errors?.bairro && (
            <p className="mt-1 text-[11px] text-red-400">{errors.bairro}</p>
          )}
        </div>
        {/* Cidade */}
        <div className="sm:col-span-3">
          <label className={labelCls}>Cidade</label>
          <input
            className={inputCls}
            value={values.cidade ?? ""}
            onChange={(e) => onChange("cidade", e.target.value)}
          />
          {errors?.cidade && (
            <p className="mt-1 text-[11px] text-red-400">{errors.cidade}</p>
          )}
        </div>
        {/* Estado */}
        <div className="sm:col-span-1">
          <label className={labelCls}>UF</label>
          <input
            className={inputCls}
            maxLength={2}
            value={values.estado ?? ""}
            onChange={(e) =>
              onChange("estado", e.target.value.toUpperCase().slice(0, 2))
            }
          />
          {errors?.estado && (
            <p className="mt-1 text-[11px] text-red-400">{errors.estado}</p>
          )}
        </div>
      </div>
    </div>
  );
}
