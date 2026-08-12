"use client";

import { useEffect, useState } from "react";
import { Check, Loader2, Globe } from "lucide-react";
import type { ProvaSocialStatsDTO } from "@/lib/provaSocial/types";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

const EMPTY: ProvaSocialStatsDTO = {
  negociosAtendidos: "",
  leadsProcessados: "",
  tempoRespostaMedio: "",
};

/**
 * Indicadores numéricos exibidos na faixa de prova social da landing page
 * pública /crm-whatsapp-ia (logo abaixo do hero). Campo vazio continua
 * mostrando o placeholder "{{PREENCHER: ...}}" no site até ser preenchido
 * aqui — nunca inventar um número.
 */
export function WebsiteConfigForm() {
  const [data, setData] = useState<ProvaSocialStatsDTO>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/painel/configuracoes/prova-social")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.stats && setData(j.stats))
      .finally(() => setLoading(false));
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch("/api/painel/configuracoes/prova-social", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar");
      setData(json.stats);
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
      <div className="flex items-center gap-2 text-navy-100/60">
        <Globe className="h-4 w-4" />
        <p className="text-xs">
          Indicadores exibidos na faixa de prova social de{" "}
          <span className="text-navy-100/80">
            leadforgedigital.com.br/crm-whatsapp-ia
          </span>
          . Deixar em branco mantém o placeholder no site.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label className={labelCls} htmlFor="pv-negocios">
            Negócios atendidos
          </label>
          <input
            id="pv-negocios"
            className={inputCls}
            placeholder="ex.: 50+"
            value={data.negociosAtendidos}
            onChange={(e) =>
              setData((prev) => ({
                ...prev,
                negociosAtendidos: e.target.value,
              }))
            }
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="pv-leads">
            Leads processados pela IA
          </label>
          <input
            id="pv-leads"
            className={inputCls}
            placeholder="ex.: 1.200+"
            value={data.leadsProcessados}
            onChange={(e) =>
              setData((prev) => ({
                ...prev,
                leadsProcessados: e.target.value,
              }))
            }
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="pv-tempo">
            Tempo médio de resposta
          </label>
          <input
            id="pv-tempo"
            className={inputCls}
            placeholder="ex.: < 30s"
            value={data.tempoRespostaMedio}
            onChange={(e) =>
              setData((prev) => ({
                ...prev,
                tempoRespostaMedio: e.target.value,
              }))
            }
          />
        </div>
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
