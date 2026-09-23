"use client";

import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";

interface SettingsDTO {
  slaUrgentBusinessDays: number;
  slaStandardBusinessDays: number;
  queueParallelism: number;
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-emerald-400/60 focus:outline-none focus:ring-1 focus:ring-emerald-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function TicketsSlaSettings() {
  const [urgent, setUrgent] = useState("1");
  const [standard, setStandard] = useState("3");
  const [parallelism, setParallelism] = useState("1");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/painel/tickets/sla")
      .then(async (response) => {
        const json = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(json?.error || "Não foi possível carregar.");
        }
        const settings = json.settings as SettingsDTO;
        setUrgent(String(settings.slaUrgentBusinessDays));
        setStandard(String(settings.slaStandardBusinessDays));
        setParallelism(String(settings.queueParallelism));
      })
      .catch((reason) =>
        setError(
          reason instanceof Error
            ? reason.message
            : "Não foi possível carregar.",
        ),
      )
      .finally(() => setLoading(false));
  }, []);

  const values = [Number(urgent), Number(standard), Number(parallelism)];
  const valid =
    values.every(Number.isInteger) &&
    values[0] >= 1 &&
    values[0] <= 30 &&
    values[1] >= 1 &&
    values[1] <= 30 &&
    values[2] >= 1 &&
    values[2] <= 50;

  async function save() {
    if (!valid) return;
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const response = await fetch("/api/painel/tickets/sla", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slaUrgentBusinessDays: values[0],
          slaStandardBusinessDays: values[1],
          queueParallelism: values[2],
        }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(json?.error || "Não foi possível salvar.");
      }
      const settings = json.settings as SettingsDTO;
      setUrgent(String(settings.slaUrgentBusinessDays));
      setStandard(String(settings.slaStandardBusinessDays));
      setParallelism(String(settings.queueParallelism));
      setSaved(true);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Não foi possível salvar.",
      );
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <p className="text-sm text-navy-100/40">Carregando...</p>;
  }

  return (
    <div className="max-w-xl space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5">
      <p className="text-xs text-navy-100/50">
        Os prazos são contados no horário de funcionamento. Alterações valem
        para novas entradas e reclassificações; não reescrevem o SLA já
        congelado nos chamados atuais.
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="sla-urgent" className={labelCls}>
            Urgente (dias úteis)
          </label>
          <input
            id="sla-urgent"
            type="number"
            min={1}
            max={30}
            value={urgent}
            onChange={(event) => setUrgent(event.target.value)}
            className={inputCls}
          />
        </div>
        <div>
          <label htmlFor="sla-standard" className={labelCls}>
            Padrão (dias úteis)
          </label>
          <input
            id="sla-standard"
            type="number"
            min={1}
            max={30}
            value={standard}
            onChange={(event) => setStandard(event.target.value)}
            className={inputCls}
          />
        </div>
      </div>

      <div>
        <label htmlFor="queue-parallelism" className={labelCls}>
          Atendimentos simultâneos
        </label>
        <input
          id="queue-parallelism"
          type="number"
          min={1}
          max={50}
          value={parallelism}
          onChange={(event) => setParallelism(event.target.value)}
          className={inputCls}
        />
        <p className="mt-1 text-xs text-navy-100/40">
          Capacidade usada somente na previsão de início da fila.
        </p>
      </div>

      {!valid && (
        <p className="text-xs text-amber-300">
          Informe dias úteis inteiros entre 1 e 30 e capacidade entre 1 e 50.
        </p>
      )}
      {error && <p className="text-xs text-red-300">{error}</p>}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={!valid || saving}
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-navy-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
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
