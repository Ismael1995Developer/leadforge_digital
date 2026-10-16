"use client";

import { useEffect, useState } from "react";
import { Check, Info, Loader2 } from "lucide-react";

interface Config {
  enabled: boolean;
  windowHours: number;
  businessHoursOnly: boolean;
  reminderEnabled: boolean;
}

const PRESETS = [24, 48, 72] as const;

/**
 * Encerramento automático de chamados em "aguardando confirmação do
 * cliente". O prazo conta da ENTREGA do pedido; o silêncio nunca vira
 * confirmação (o motivo registrado é "sem resposta no prazo"). Desligado, o
 * chamado fica aguardando o cliente ou o gestor.
 */
export function ClosureAutoSettings() {
  const [cfg, setCfg] = useState<Config | null>(null);
  const [saved, setSaved] = useState<Config | null>(null);
  const [saving, setSaving] = useState(false);
  const [ok, setOk] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/painel/tickets/encerramento-automatico")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: Config | null) => {
        if (!j) return;
        setCfg(j);
        setSaved(j);
      });
  }, []);

  if (!cfg || !saved) return null;

  const dirty = JSON.stringify(cfg) !== JSON.stringify(saved);
  const unit = cfg.businessHoursOnly ? "horas úteis" : "horas corridas";

  const save = async () => {
    setSaving(true);
    setError(null);
    setOk(false);
    try {
      const res = await fetch("/api/painel/tickets/encerramento-automatico", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cfg),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar");
      setCfg(json);
      setSaved(json);
      setOk(true);
      setTimeout(() => setOk(false), 2500);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-4 max-w-xl space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-white">
            Encerramento automático de chamados
          </p>
          <p className="text-xs text-navy-100/50">
            Quando aguardam confirmação do cliente
          </p>
        </div>
        <input
          type="checkbox"
          aria-label="Ativar encerramento automático"
          checked={cfg.enabled}
          onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })}
          className="mt-1 h-5 w-5"
        />
      </div>

      <fieldset
        disabled={!cfg.enabled}
        className="space-y-4 disabled:opacity-50"
      >
        <div>
          <p className="mb-1 text-xs font-medium text-navy-100/60">
            Prazo para encerramento
          </p>
          <div className="space-y-1">
            {PRESETS.map((h) => (
              <label
                key={h}
                className="flex items-center gap-2 text-sm text-white"
              >
                <input
                  type="radio"
                  name="closure-window"
                  checked={cfg.windowHours === h}
                  onChange={() => setCfg({ ...cfg, windowHours: h })}
                />
                {h} horas{h === 48 ? " (recomendado)" : ""}
              </label>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-1 text-xs font-medium text-navy-100/60">
            Contagem do prazo
          </p>
          <label className="flex items-center gap-2 text-sm text-white">
            <input
              type="radio"
              name="closure-count"
              checked={!cfg.businessHoursOnly}
              onChange={() => setCfg({ ...cfg, businessHoursOnly: false })}
            />
            Horas corridas
          </label>
          <label className="flex items-center gap-2 text-sm text-white">
            <input
              type="radio"
              name="closure-count"
              checked={cfg.businessHoursOnly}
              onChange={() => setCfg({ ...cfg, businessHoursOnly: true })}
            />
            Horas úteis
          </label>
        </div>

        <label className="flex items-center gap-2 text-sm text-white">
          <input
            type="checkbox"
            checked={cfg.reminderEnabled}
            onChange={(e) =>
              setCfg({ ...cfg, reminderEnabled: e.target.checked })
            }
          />
          Enviar lembrete ao cliente antes do encerramento
        </label>
      </fieldset>

      <p className="flex items-start gap-2 rounded-lg border border-white/10 bg-navy-950/40 p-3 text-xs text-navy-100/60">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          {cfg.enabled
            ? `Após ${cfg.windowHours} ${unit} sem manifestação, contadas da entrega do pedido, o chamado elegível é encerrado automaticamente${cfg.reminderEnabled ? ", com lembrete prévio" : ""}. O silêncio não é registrado como confirmação.`
            : "Desligado: o chamado continua aguardando a resposta do cliente ou a decisão do gestor."}
        </span>
      </p>

      {error && <p className="text-xs text-red-400">{error}</p>}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={saving || !dirty}
          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg disabled:opacity-50"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {saving ? "Salvando..." : "Salvar"}
        </button>
        {ok && (
          <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300">
            <Check className="h-3.5 w-3.5" /> Salvo!
          </span>
        )}
      </div>
    </div>
  );
}
