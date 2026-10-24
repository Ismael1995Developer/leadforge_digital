"use client";

import { useEffect, useState } from "react";
import { Check, Loader2, Trash2 } from "lucide-react";
import type {
  BusinessHoursDTO,
  CalendarExceptionDTO,
  CalendarExceptionKind,
} from "@backend/lib/empresa/types";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

const WEEKDAYS = [
  { value: 0, label: "Dom" },
  { value: 1, label: "Seg" },
  { value: 2, label: "Ter" },
  { value: 3, label: "Qua" },
  { value: 4, label: "Qui" },
  { value: 5, label: "Sex" },
  { value: 6, label: "Sáb" },
];

const EMPTY_HOURS: BusinessHoursDTO = {
  businessDays: [1, 2, 3, 4, 5],
  businessStart: "08:00",
  businessEnd: "18:00",
  timezone: "America/Sao_Paulo",
};

interface NewException {
  date: string;
  kind: CalendarExceptionKind;
  start: string;
  end: string;
  reason: string;
}

const EMPTY_NEW_EXCEPTION: NewException = {
  date: "",
  kind: "CLOSED",
  start: "09:00",
  end: "13:00",
  reason: "",
};

/**
 * Horário de funcionamento da EMPRESA — referência única do SLA da fila de
 * Tickets (2C). Card ADJACENTE a "Dados da empresa" (mesma área da tela),
 * mas endpoints próprios (`requireTicketsOwner`) — nunca o PATCH de
 * `/empresa`. Nunca edita a janela do aprovador (2B) nem a jornada de
 * colaborador: são calendários independentes, de propósito.
 */
export function EmpresaHorarioSettings() {
  const [hours, setHours] = useState<BusinessHoursDTO>(EMPTY_HOURS);
  const [exceptions, setExceptions] = useState<CalendarExceptionDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [newException, setNewException] =
    useState<NewException>(EMPTY_NEW_EXCEPTION);
  const [addingException, setAddingException] = useState(false);
  const [exceptionError, setExceptionError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      fetch("/api/painel/configuracoes/empresa/horario-funcionamento").then(
        (r) => (r.ok ? r.json() : null),
      ),
      fetch(
        "/api/painel/configuracoes/empresa/horario-funcionamento/excecoes",
      ).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([hoursJson, exceptionsJson]) => {
        if (hoursJson?.businessHours) setHours(hoursJson.businessHours);
        if (exceptionsJson?.exceptions)
          setExceptions(exceptionsJson.exceptions);
      })
      .finally(() => setLoading(false));
  }, []);

  const toggleDay = (day: number) => {
    setHours((prev) => ({
      ...prev,
      businessDays: prev.businessDays.includes(day)
        ? prev.businessDays.filter((d) => d !== day)
        : [...prev.businessDays, day].sort((a, b) => a - b),
    }));
  };

  const saveHours = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch(
        "/api/painel/configuracoes/empresa/horario-funcionamento",
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(hours),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar");
      setHours(json.businessHours);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  const addException = async () => {
    setAddingException(true);
    setExceptionError(null);
    try {
      const body =
        newException.kind === "OPEN"
          ? newException
          : { ...newException, start: undefined, end: undefined };
      const res = await fetch(
        "/api/painel/configuracoes/empresa/horario-funcionamento/excecoes",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao cadastrar exceção");
      setExceptions((prev) =>
        [...prev, json.exception].sort((a, b) => a.date.localeCompare(b.date)),
      );
      setNewException(EMPTY_NEW_EXCEPTION);
    } catch (e) {
      setExceptionError(
        e instanceof Error ? e.message : "Erro ao cadastrar exceção",
      );
    } finally {
      setAddingException(false);
    }
  };

  const removeException = async (id: string) => {
    const anterior = exceptions;
    setExceptions((prev) => prev.filter((exc) => exc.id !== id));
    const res = await fetch(
      `/api/painel/configuracoes/empresa/horario-funcionamento/excecoes/${id}`,
      { method: "DELETE" },
    );
    if (!res.ok) setExceptions(anterior); // reverte se a exclusão falhar
  };

  if (loading) {
    return <p className="text-sm text-navy-100/40">Carregando...</p>;
  }

  return (
    <div className="max-w-xl space-y-5 rounded-2xl border border-white/10 bg-white/5 p-5">
      <div>
        <p className="mb-2 text-xs font-medium text-navy-100/60">
          Dias de atendimento
        </p>
        <div className="flex flex-wrap gap-2">
          {WEEKDAYS.map((day) => {
            const active = hours.businessDays.includes(day.value);
            return (
              <button
                key={day.value}
                type="button"
                onClick={() => toggleDay(day.value)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-orange-400/60 bg-orange-400/20 text-orange-200"
                    : "border-white/10 bg-navy-950/60 text-navy-100/50"
                }`}
              >
                {day.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="horario-start">
            Início do expediente
          </label>
          <input
            id="horario-start"
            type="time"
            className={inputCls}
            value={hours.businessStart}
            onChange={(e) =>
              setHours((prev) => ({ ...prev, businessStart: e.target.value }))
            }
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="horario-end">
            Fim do expediente
          </label>
          <input
            id="horario-end"
            type="time"
            className={inputCls}
            value={hours.businessEnd}
            onChange={(e) =>
              setHours((prev) => ({ ...prev, businessEnd: e.target.value }))
            }
          />
        </div>
      </div>

      <div>
        <label className={labelCls} htmlFor="horario-timezone">
          Fuso horário (IANA)
        </label>
        <input
          id="horario-timezone"
          className={inputCls}
          placeholder="America/Sao_Paulo"
          value={hours.timezone}
          onChange={(e) =>
            setHours((prev) => ({ ...prev, timezone: e.target.value }))
          }
        />
      </div>

      {error && <p className="text-xs text-red-400">{error}</p>}

      <div className="flex items-center gap-3 pt-1">
        <button
          type="button"
          onClick={saveHours}
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {saving ? "Salvando..." : "Salvar horário"}
        </button>
        {saved && (
          <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300">
            <Check className="h-3.5 w-3.5" /> Salvo!
          </span>
        )}
      </div>

      <div className="border-t border-white/10 pt-4">
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-navy-100/40">
          Exceções do calendário
        </p>
        <p className="mb-3 text-xs text-navy-100/50">
          Recesso, feriado local ou plantão — vale só para prazos calculados
          depois de cadastrada.
        </p>

        {exceptions.length > 0 && (
          <ul className="mb-3 space-y-1.5">
            {exceptions.map((exc) => (
              <li
                key={exc.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2 text-xs"
              >
                <span className="text-navy-100/80">
                  <span className="font-medium text-white">{exc.date}</span> ·{" "}
                  {exc.kind === "CLOSED"
                    ? "Fechado"
                    : `Aberto ${exc.start}–${exc.end}`}{" "}
                  · {exc.reason}
                </span>
                <button
                  type="button"
                  onClick={() => removeException(exc.id)}
                  className="shrink-0 text-navy-100/40 hover:text-red-400"
                  aria-label={`Remover exceção de ${exc.date}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div>
            <label className={labelCls} htmlFor="exc-date">
              Data
            </label>
            <input
              id="exc-date"
              type="date"
              className={inputCls}
              value={newException.date}
              onChange={(e) =>
                setNewException((prev) => ({ ...prev, date: e.target.value }))
              }
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="exc-kind">
              Tipo
            </label>
            <select
              id="exc-kind"
              className={inputCls}
              value={newException.kind}
              onChange={(e) =>
                setNewException((prev) => ({
                  ...prev,
                  kind: e.target.value as CalendarExceptionKind,
                }))
              }
            >
              <option value="CLOSED">Fechado (recesso/feriado/ponte)</option>
              <option value="OPEN">Aberto (plantão especial)</option>
            </select>
          </div>
          {newException.kind === "OPEN" && (
            <>
              <div>
                <label className={labelCls} htmlFor="exc-start">
                  Início do plantão
                </label>
                <input
                  id="exc-start"
                  type="time"
                  className={inputCls}
                  value={newException.start}
                  onChange={(e) =>
                    setNewException((prev) => ({
                      ...prev,
                      start: e.target.value,
                    }))
                  }
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="exc-end">
                  Fim do plantão
                </label>
                <input
                  id="exc-end"
                  type="time"
                  className={inputCls}
                  value={newException.end}
                  onChange={(e) =>
                    setNewException((prev) => ({
                      ...prev,
                      end: e.target.value,
                    }))
                  }
                />
              </div>
            </>
          )}
          <div className="sm:col-span-2">
            <label className={labelCls} htmlFor="exc-reason">
              Motivo
            </label>
            <input
              id="exc-reason"
              className={inputCls}
              placeholder="Ex.: recesso de fim de ano"
              value={newException.reason}
              onChange={(e) =>
                setNewException((prev) => ({
                  ...prev,
                  reason: e.target.value,
                }))
              }
            />
          </div>
        </div>

        {exceptionError && (
          <p className="mt-2 text-xs text-red-400">{exceptionError}</p>
        )}

        <button
          type="button"
          onClick={addException}
          disabled={
            addingException || !newException.date || !newException.reason
          }
          className="mt-3 inline-flex items-center gap-2 rounded-lg border border-white/10 bg-navy-950/60 px-4 py-2 text-sm font-medium text-white transition-colors hover:border-orange-400/40 disabled:opacity-50"
        >
          {addingException && <Loader2 className="h-4 w-4 animate-spin" />}
          {addingException ? "Adicionando..." : "Adicionar exceção"}
        </button>
      </div>
    </div>
  );
}
