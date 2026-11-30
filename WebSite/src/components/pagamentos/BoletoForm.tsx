"use client";

import { useState } from "react";
import { Barcode, Loader2 } from "lucide-react";
import { BR_UFS, toUf } from "@backend/lib/pagamentos/uf";

export interface BoletoAddress {
  zipCode: string;
  streetName: string;
  streetNumber: string;
  neighborhood: string;
  city: string;
  state: string;
}

export interface BoletoSubmit {
  email: string;
  docType?: "CPF" | "CNPJ";
  docNumber?: string;
  firstName: string;
  lastName: string;
  address: BoletoAddress;
}

interface BoletoFormProps {
  payerEmail?: string;
  payerName?: string;
  payerDocType?: "CPF" | "CNPJ";
  payerDocNumber?: string;
  payerAddress?: {
    zipCode?: string;
    streetName?: string;
    streetNumber?: string;
    neighborhood?: string;
    city?: string;
    state?: string;
  };
  onSubmit: (data: BoletoSubmit) => Promise<void>;
}

function formatCep(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 5) return digits;
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

function splitName(full: string): { first: string; last: string } | null {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  return { first: parts[0]!, last: parts.slice(1).join(" ") };
}

const fieldCls =
  "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-none";

/**
 * Boleto fora do Payment Brick. O Brick consulta o CEP no próprio Mercado
 * Pago (falha com 401) e devolve a UF por extenso, o que a Orders API recusa.
 */
export function BoletoForm({
  payerEmail,
  payerName,
  payerDocType,
  payerDocNumber,
  payerAddress,
  onSubmit,
}: BoletoFormProps) {
  const [email, setEmail] = useState(payerEmail ?? "");
  const [name, setName] = useState(payerName ?? "");
  const [docType, setDocType] = useState<"CPF" | "CNPJ">(payerDocType ?? "CPF");
  const [docNumber, setDocNumber] = useState(payerDocNumber ?? "");
  const [zipCode, setZipCode] = useState(
    formatCep(payerAddress?.zipCode ?? ""),
  );
  const [streetName, setStreetName] = useState(payerAddress?.streetName ?? "");
  const [streetNumber, setStreetNumber] = useState(
    payerAddress?.streetNumber ?? "",
  );
  const [neighborhood, setNeighborhood] = useState(
    payerAddress?.neighborhood ?? "",
  );
  const [city, setCity] = useState(payerAddress?.city ?? "");
  const [uf, setUf] = useState(toUf(payerAddress?.state) ?? "");
  const [cepHint, setCepHint] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const onCep = async (raw: string) => {
    const masked = formatCep(raw);
    setZipCode(masked);
    setCepHint(null);
    const digits = masked.replace(/\D/g, "");
    if (digits.length !== 8) return;
    setSearching(true);
    try {
      const res = await fetch(`/api/public/cep/${digits}`);
      const json = (await res.json().catch(() => null)) as {
        address?: {
          address?: string;
          neighborhood?: string;
          city?: string;
          state?: string;
        };
      } | null;
      if (res.ok && json?.address) {
        if (json.address.address) setStreetName(json.address.address);
        if (json.address.neighborhood)
          setNeighborhood(json.address.neighborhood);
        if (json.address.city) setCity(json.address.city);
        const nextUf = toUf(json.address.state);
        if (nextUf) setUf(nextUf);
        setCepHint(null);
      } else if (res.status === 404) {
        setCepHint(
          "CEP não encontrado. Confira os números ou preencha o endereço.",
        );
      } else {
        setCepHint("Não deu para buscar o CEP agora. Preencha o endereço.");
      }
    } catch {
      setCepHint("Não deu para buscar o CEP agora. Preencha o endereço.");
    } finally {
      setSearching(false);
    }
  };

  const submit = async () => {
    const names = splitName(name);
    const digits = docNumber.replace(/\D/g, "");
    const cep = zipCode.replace(/\D/g, "");
    if (!email.trim()) {
      setError("Informe seu e-mail para receber o boleto.");
      return;
    }
    if (!names) {
      setError("Informe nome e sobrenome.");
      return;
    }
    if (
      !payerDocNumber &&
      (docType === "CPF" ? digits.length !== 11 : digits.length !== 14)
    ) {
      setError(
        docType === "CPF"
          ? "Informe um CPF válido."
          : "Informe um CNPJ válido.",
      );
      return;
    }
    if (
      cep.length !== 8 ||
      !streetName.trim() ||
      !streetNumber.trim() ||
      !city.trim() ||
      !toUf(uf)
    ) {
      setError("Preencha CEP, rua, número, cidade e UF.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await onSubmit({
        email: (payerEmail || email).trim(),
        docType: payerDocNumber ? payerDocType : docType,
        docNumber: payerDocNumber ? payerDocNumber : digits,
        firstName: names.first,
        lastName: names.last,
        address: {
          zipCode: cep,
          streetName: streetName.trim(),
          streetNumber: streetNumber.trim(),
          neighborhood: neighborhood.trim(),
          city: city.trim(),
          state: toUf(uf)!,
        },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao gerar o boleto.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-800 text-white">
          <Barcode className="h-5 w-5" />
        </span>
        <div>
          <p className="text-sm font-semibold text-navy-950">Boleto</p>
          <p className="text-xs text-slate-600">
            O CEP preenche a rua, o bairro, a cidade e a UF
          </p>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {!payerEmail && (
          <label className="block text-xs font-medium text-slate-600 sm:col-span-2">
            E-mail
            <input
              type="email"
              autoComplete="email"
              className={fieldCls}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
        )}
        <label className="block text-xs font-medium text-slate-600 sm:col-span-2">
          Nome completo
          <input
            autoComplete="name"
            className={fieldCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {!payerDocNumber && (
          <>
            <label className="block text-xs font-medium text-slate-600">
              Documento
              <select
                className={fieldCls}
                value={docType}
                onChange={(e) =>
                  setDocType(e.target.value === "CNPJ" ? "CNPJ" : "CPF")
                }
              >
                <option value="CPF">CPF</option>
                <option value="CNPJ">CNPJ</option>
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-600">
              Número
              <input
                inputMode="numeric"
                autoComplete="off"
                className={fieldCls}
                value={docNumber}
                onChange={(e) => setDocNumber(e.target.value)}
              />
            </label>
          </>
        )}
        <label className="block text-xs font-medium text-slate-600">
          CEP
          <span className="relative block">
            <input
              inputMode="numeric"
              autoComplete="postal-code"
              className={fieldCls}
              placeholder="00000-000"
              maxLength={9}
              value={zipCode}
              onChange={(e) => void onCep(e.target.value)}
            />
            {searching && (
              <Loader2 className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-slate-400" />
            )}
          </span>
        </label>
        <label className="block text-xs font-medium text-slate-600">
          Número
          <input
            className={fieldCls}
            value={streetNumber}
            onChange={(e) => setStreetNumber(e.target.value)}
          />
        </label>
        <label className="block text-xs font-medium text-slate-600 sm:col-span-2">
          Rua
          <input
            autoComplete="address-line1"
            className={fieldCls}
            value={streetName}
            onChange={(e) => setStreetName(e.target.value)}
          />
        </label>
        <label className="block text-xs font-medium text-slate-600">
          Bairro
          <input
            className={fieldCls}
            value={neighborhood}
            onChange={(e) => setNeighborhood(e.target.value)}
          />
        </label>
        <label className="block text-xs font-medium text-slate-600">
          Cidade
          <input
            className={fieldCls}
            value={city}
            onChange={(e) => setCity(e.target.value)}
          />
        </label>
        <label className="block text-xs font-medium text-slate-600">
          UF
          <select
            aria-label="UF"
            className={fieldCls}
            value={uf}
            onChange={(e) => setUf(e.target.value)}
          >
            <option value="">Selecione</option>
            {BR_UFS.map((item) => (
              <option key={item.uf} value={item.uf}>
                {item.uf} — {item.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {cepHint && <p className="mt-2 text-xs text-slate-600">{cepHint}</p>}
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}

      <button
        type="button"
        onClick={() => void submit()}
        disabled={loading || searching}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-slate-800 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-900 disabled:opacity-60"
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Barcode className="h-4 w-4" />
        )}
        {loading ? "Gerando boleto..." : "Gerar boleto"}
      </button>
    </div>
  );
}
