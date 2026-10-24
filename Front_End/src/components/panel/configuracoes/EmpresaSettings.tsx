"use client";

import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { maskPhone, maskCpfCnpj } from "@backend/lib/shared/masks";
import type { CompanyInfoDTO } from "@backend/lib/empresa/types";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

const EMPTY: CompanyInfoDTO = {
  phone: "",
  email: "",
  location: "",
  legalName: "",
  cpfCnpj: "",
  fullAddress: "",
};

/** Dados de contato exibidos na proposta comercial (telefone, e-mail, cidade). Admin. */
export function EmpresaSettings() {
  const [data, setData] = useState<CompanyInfoDTO>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/painel/configuracoes/empresa")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.company && setData(j.company))
      .finally(() => setLoading(false));
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch("/api/painel/configuracoes/empresa", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar");
      setData(json.company);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-navy-100/40">Carregando...</p>;
  }

  return (
    <div className="max-w-xl space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="empresa-phone">
            Telefone / WhatsApp
          </label>
          <input
            id="empresa-phone"
            className={inputCls}
            placeholder="(54) 99999-9999"
            inputMode="numeric"
            value={data.phone}
            onChange={(e) =>
              setData((prev) => ({
                ...prev,
                phone: maskPhone(e.target.value),
              }))
            }
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="empresa-email">
            E-mail
          </label>
          <input
            id="empresa-email"
            type="email"
            className={inputCls}
            placeholder="contato@empresa.com"
            value={data.email}
            onChange={(e) =>
              setData((prev) => ({ ...prev, email: e.target.value }))
            }
          />
        </div>
      </div>
      <div>
        <label className={labelCls} htmlFor="empresa-location">
          Cidade / Localização
        </label>
        <input
          id="empresa-location"
          className={inputCls}
          placeholder="Caxias do Sul - RS"
          value={data.location}
          onChange={(e) =>
            setData((prev) => ({ ...prev, location: e.target.value }))
          }
        />
      </div>

      <p className="pt-2 text-xs font-semibold uppercase tracking-wide text-navy-100/40">
        Dados para o Gerador de Contrato (CONTRATADA)
      </p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="empresa-legalName">
            Razão social / nome completo
          </label>
          <input
            id="empresa-legalName"
            className={inputCls}
            placeholder="Ex.: José Ismael Correia"
            value={data.legalName}
            onChange={(e) =>
              setData((prev) => ({ ...prev, legalName: e.target.value }))
            }
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="empresa-cpfCnpj">
            CPF / CNPJ
          </label>
          <input
            id="empresa-cpfCnpj"
            className={inputCls}
            placeholder="000.000.000-00"
            inputMode="numeric"
            value={data.cpfCnpj}
            onChange={(e) =>
              setData((prev) => ({
                ...prev,
                cpfCnpj: maskCpfCnpj(e.target.value),
              }))
            }
          />
        </div>
      </div>
      <div>
        <label className={labelCls} htmlFor="empresa-fullAddress">
          Endereço completo
        </label>
        <input
          id="empresa-fullAddress"
          className={inputCls}
          placeholder="Rua Exemplo, 123 - Bairro, Caxias do Sul - RS"
          value={data.fullAddress}
          onChange={(e) =>
            setData((prev) => ({ ...prev, fullAddress: e.target.value }))
          }
        />
      </div>

      {error && <p className="text-xs text-red-400">{error}</p>}

      <div className="flex items-center gap-3 pt-1">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {saving ? "Salvando..." : "Salvar"}
        </button>
        {saved && (
          <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300">
            <Check className="h-3.5 w-3.5" /> Salvo!
          </span>
        )}
      </div>
    </div>
  );
}
