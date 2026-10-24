"use client";

import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import type { EditorialReminderSettingsDTO } from "@backend/lib/calendario-editorial/reminder-settings";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

const EMPTY: EditorialReminderSettingsDTO = {
  enabled: true,
  sendHour: 8,
  advanceDays: 1,
};

const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** Liga/desliga, horário e antecedência do lembrete do calendário editorial. Admin. */
export function LembretesEditorialSettings() {
  const [data, setData] = useState<EditorialReminderSettingsDTO>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/painel/configuracoes/lembretes-editorial")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.settings && setData(j.settings))
      .finally(() => setLoading(false));
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch("/api/painel/configuracoes/lembretes-editorial", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar");
      setData(json.settings);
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
      <label className="flex cursor-pointer items-center gap-2.5">
        <input
          type="checkbox"
          checked={data.enabled}
          onChange={(e) =>
            setData((prev) => ({ ...prev, enabled: e.target.checked }))
          }
          className="h-4 w-4 rounded border-white/20 bg-navy-950/60 text-orange-500 accent-orange-500 focus:ring-orange-400/40"
        />
        <span className="text-sm text-white">Lembretes ativados</span>
      </label>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="lembrete-hora">
            Horário de envio
          </label>
          <select
            id="lembrete-hora"
            className={inputCls}
            value={data.sendHour}
            disabled={!data.enabled}
            onChange={(e) =>
              setData((prev) => ({
                ...prev,
                sendHour: Number(e.target.value),
              }))
            }
          >
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h} className="bg-navy-950">
                {hourLabel(h)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor="lembrete-antecedencia">
            Antecedência (dias)
          </label>
          <input
            id="lembrete-antecedencia"
            type="number"
            min={1}
            max={14}
            className={inputCls}
            disabled={!data.enabled}
            value={data.advanceDays}
            onChange={(e) =>
              setData((prev) => ({
                ...prev,
                advanceDays: Math.min(
                  14,
                  Math.max(1, Number(e.target.value) || 1),
                ),
              }))
            }
          />
        </div>
      </div>
      <p className="text-xs text-navy-100/40">
        {data.advanceDays === 1
          ? "Avisa sobre os posts e reuniões do dia seguinte."
          : `Avisa sobre os posts e reuniões de ${data.advanceDays} dias à frente.`}{" "}
        Enviado por e-mail aos usuários do departamento &quot;Social Mídia&quot;
        (ou admins, se ninguém estiver nesse departamento).
      </p>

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
