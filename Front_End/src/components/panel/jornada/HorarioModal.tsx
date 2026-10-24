"use client";

import { useEffect, useState } from "react";
import { Plus, X, Coffee } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { DAY_LABELS, defaultSchedule } from "@backend/lib/usuarios/schedule";
import type { WorkScheduleDTO, WorkBreak } from "@backend/lib/usuarios/types";
import type { SpaceId } from "@backend/lib/spaces/config";

interface Props {
  userId: string;
  userName: string;
  /** Espaço ativo (Fase 8.4 — jornada por userId+space); só usado como
   *  placeholder inicial enquanto o GET carrega — o servidor resolve o
   *  espaço real por sessão, este valor nunca é enviado ao PUT. */
  space: SpaceId;
  onClose: () => void;
  onSaved: () => void;
}

const inputCls =
  "rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

/** Presets de carga semanal (Fase 9.2) — em horas, convertidos pra minutos ao salvar. */
const WEEKLY_TARGET_PRESET_HOURS = [20, 40, 44, 50];
const MIN_WEEKLY_TARGET_HOURS = 1;
const MAX_WEEKLY_TARGET_HOURS = 80;

export function HorarioModal({
  userId,
  userName,
  space,
  onClose,
  onSaved,
}: Props) {
  const [sched, setSched] = useState<WorkScheduleDTO>(() =>
    defaultSchedule(userId, space),
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/painel/usuarios/${userId}/horario`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.schedule) setSched(j.schedule);
      })
      .finally(() => setLoading(false));
  }, [userId]);

  const toggleDay = (d: number) =>
    setSched((s) => ({
      ...s,
      workDays: s.workDays.includes(d)
        ? s.workDays.filter((x) => x !== d)
        : [...s.workDays, d].sort((a, b) => a - b),
    }));

  const updateBreak = (i: number, patch: Partial<WorkBreak>) =>
    setSched((s) => ({
      ...s,
      breaks: s.breaks.map((b, idx) => (idx === i ? { ...b, ...patch } : b)),
    }));

  const addBreak = () =>
    setSched((s) => ({
      ...s,
      breaks: [...s.breaks, { start: "12:00", end: "13:00", label: "Almoço" }],
    }));

  const removeBreak = (i: number) =>
    setSched((s) => ({ ...s, breaks: s.breaks.filter((_, idx) => idx !== i) }));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/painel/usuarios/${userId}/horario`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workDays: sched.workDays,
          workStart: sched.workStart,
          workEnd: sched.workEnd,
          breaks: sched.breaks,
          autoPause: sched.autoPause,
          autoCloseAtEnd: sched.autoCloseAtEnd,
          weeklyTargetMinutes: sched.weeklyTargetMinutes,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar horário");
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Horário de trabalho${userName ? ` — ${userName}` : ""}`}
      onClose={onClose}
    >
      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando horário…</p>
      ) : (
        <div className="space-y-5">
          {/* Dias de trabalho */}
          <div>
            <label className={labelCls}>Dias de trabalho</label>
            <div className="flex flex-wrap gap-1.5">
              {DAY_LABELS.map((lbl, d) => {
                const on = sched.workDays.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => toggleDay(d)}
                    className={`h-9 w-12 rounded-lg border text-xs font-medium transition-colors ${
                      on
                        ? "border-orange-400/50 bg-orange-500/15 text-orange-200"
                        : "border-white/10 text-navy-100/50 hover:bg-white/5"
                    }`}
                  >
                    {lbl}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Expediente */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelCls} htmlFor="ws">
                Início do expediente
              </label>
              <input
                id="ws"
                type="time"
                value={sched.workStart}
                onChange={(e) =>
                  setSched((s) => ({ ...s, workStart: e.target.value }))
                }
                className={`${inputCls} w-full`}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="we">
                Fim do expediente
              </label>
              <input
                id="we"
                type="time"
                value={sched.workEnd}
                onChange={(e) =>
                  setSched((s) => ({ ...s, workEnd: e.target.value }))
                }
                className={`${inputCls} w-full`}
              />
            </div>
          </div>

          {/* Carga semanal (meta) — Fase 9.2. Independente da grade diária
              acima: mudar dias/horário aqui NUNCA recalcula a meta sozinha. */}
          <div>
            <label className={labelCls}>Carga horária semanal (meta)</label>
            <div className="flex flex-wrap gap-1.5">
              {WEEKLY_TARGET_PRESET_HOURS.map((h) => {
                const on = sched.weeklyTargetMinutes === h * 60;
                return (
                  <button
                    key={h}
                    type="button"
                    onClick={() =>
                      setSched((s) => ({ ...s, weeklyTargetMinutes: h * 60 }))
                    }
                    className={`h-9 rounded-lg border px-3 text-xs font-medium transition-colors ${
                      on
                        ? "border-orange-400/50 bg-orange-500/15 text-orange-200"
                        : "border-white/10 text-navy-100/50 hover:bg-white/5"
                    }`}
                  >
                    {h}h
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() =>
                  setSched((s) => ({ ...s, weeklyTargetMinutes: null }))
                }
                className={`h-9 rounded-lg border px-3 text-xs font-medium transition-colors ${
                  sched.weeklyTargetMinutes == null
                    ? "border-orange-400/50 bg-orange-500/15 text-orange-200"
                    : "border-white/10 text-navy-100/50 hover:bg-white/5"
                }`}
              >
                Sem meta
              </button>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <span className="text-xs text-navy-100/50">Personalizado:</span>
              <input
                type="number"
                min={MIN_WEEKLY_TARGET_HOURS}
                max={MAX_WEEKLY_TARGET_HOURS}
                step={1}
                value={
                  sched.weeklyTargetMinutes != null &&
                  !WEEKLY_TARGET_PRESET_HOURS.includes(
                    sched.weeklyTargetMinutes / 60,
                  )
                    ? Math.round(sched.weeklyTargetMinutes / 60)
                    : ""
                }
                onChange={(e) => {
                  const raw = e.target.value;
                  setSched((s) => ({
                    ...s,
                    weeklyTargetMinutes:
                      raw === ""
                        ? null
                        : Math.min(
                            MAX_WEEKLY_TARGET_HOURS,
                            Math.max(
                              MIN_WEEKLY_TARGET_HOURS,
                              Math.round(Number(raw)),
                            ),
                          ) * 60,
                  }));
                }}
                placeholder="h/semana"
                className={`${inputCls} w-24 px-2 py-1.5`}
              />
              <span className="text-xs text-navy-100/40">horas/semana</span>
            </div>
            <p className="mt-1.5 text-[11px] text-navy-100/30">
              Campo vazio ou o botão &ldquo;Sem meta&rdquo; desligam o
              acompanhamento de meta semanal pra este colaborador.
            </p>
          </div>

          {/* Intervalos */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <label className={`${labelCls} mb-0`}>
                Intervalos (almoço, café…)
              </label>
              <button
                type="button"
                onClick={addBreak}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-[11px] text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
              >
                <Plus className="h-3 w-3" />
                Adicionar
              </button>
            </div>
            <div className="space-y-2">
              {sched.breaks.length === 0 && (
                <p className="rounded-lg border border-white/5 bg-navy-950/40 px-3 py-2 text-xs text-navy-100/30">
                  Nenhum intervalo configurado.
                </p>
              )}
              {sched.breaks.map((b, i) => (
                <div
                  key={i}
                  className="flex items-center gap-2 rounded-lg border border-white/10 bg-navy-950/40 px-2 py-1.5"
                >
                  <Coffee className="h-3.5 w-3.5 shrink-0 text-amber-300/70" />
                  <input
                    value={b.label}
                    onChange={(e) => updateBreak(i, { label: e.target.value })}
                    placeholder="Almoço"
                    className={`${inputCls} flex-1 px-2 py-1`}
                  />
                  <input
                    type="time"
                    value={b.start}
                    onChange={(e) => updateBreak(i, { start: e.target.value })}
                    className={`${inputCls} px-2 py-1`}
                  />
                  <span className="text-navy-100/30">–</span>
                  <input
                    type="time"
                    value={b.end}
                    onChange={(e) => updateBreak(i, { end: e.target.value })}
                    className={`${inputCls} px-2 py-1`}
                  />
                  <button
                    type="button"
                    onClick={() => removeBreak(i)}
                    className="shrink-0 text-navy-100/30 hover:text-red-400"
                    aria-label="Remover intervalo"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Auto-pausa */}
          <label className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/5 p-3">
            <input
              type="checkbox"
              checked={sched.autoPause}
              onChange={(e) =>
                setSched((s) => ({ ...s, autoPause: e.target.checked }))
              }
              className="mt-0.5 h-4 w-4 accent-emerald-500"
            />
            <span>
              <span className="block text-sm font-medium text-white">
                Pausar o cronômetro automaticamente
              </span>
              <span className="block text-xs text-navy-100/50">
                Ao entrar em um intervalo ou após o fim do expediente, os
                cronômetros ativos param e salvam o tempo sozinhos.
              </span>
            </span>
          </label>

          {/* Auto-fechar no fim do expediente */}
          <label className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/5 p-3">
            <input
              type="checkbox"
              checked={sched.autoCloseAtEnd}
              onChange={(e) =>
                setSched((s) => ({ ...s, autoCloseAtEnd: e.target.checked }))
              }
              className="mt-0.5 h-4 w-4 accent-emerald-500"
            />
            <span>
              <span className="block text-sm font-medium text-white">
                Fechar no fim do expediente (anti-esquecimento)
              </span>
              <span className="block text-xs text-navy-100/50">
                Se um cronômetro ficar aberto além do horário (ex.: esqueceu e
                fechou o navegador), o tempo é limitado ao fim do expediente do
                dia — não conta a madrugada. Você pode corrigir a sessão depois.
              </span>
            </span>
          </label>

          {error && (
            <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
            >
              {saving ? "Salvando..." : "Salvar horário"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
