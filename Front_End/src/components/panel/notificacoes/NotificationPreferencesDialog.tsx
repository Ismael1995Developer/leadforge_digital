"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/utils/utils";

interface PreferenceItem {
  key: string;
  label: string;
  description: string;
  enabled: boolean;
}

/**
 * Preferências do sino (FIX.11): um switch por categoria que EXISTE, salvo na
 * hora (padrão do painel: sem botão "Salvar"). O servidor decide a lista e o
 * valor efetivo; aqui só se envia `{ type, enabled }` do próprio usuário.
 * Otimista: o switch muda já e volta se o servidor recusar.
 *
 * Renderizado em portal (como os avisos do sino) para não ficar preso ao
 * dropdown nem ao `overflow` da sidebar; no celular ocupa a largura útil.
 */
export function NotificationPreferencesDialog({
  onClose,
}: {
  onClose: () => void;
}) {
  const [items, setItems] = useState<PreferenceItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/painel/notificacoes/preferencias")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error())))
      .then((data: { preferences: PreferenceItem[] }) => {
        if (!cancelled) setItems(data.preferences);
      })
      .catch(() => {
        if (!cancelled) setError("Não foi possível carregar as preferências.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    closeRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const toggle = useCallback(async (key: string, enabled: boolean) => {
    setError(null);
    setSaving(key);
    setItems((prev) =>
      prev ? prev.map((i) => (i.key === key ? { ...i, enabled } : i)) : prev,
    );
    try {
      const res = await fetch("/api/painel/notificacoes/preferencias", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: key, enabled }),
      });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { preferences: PreferenceItem[] };
      setItems(data.preferences);
    } catch {
      setItems((prev) =>
        prev
          ? prev.map((i) => (i.key === key ? { ...i, enabled: !enabled } : i))
          : prev,
      );
      setError("Não foi possível salvar. Tente de novo.");
    } finally {
      setSaving(null);
    }
  }, []);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 p-3 sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="notif-prefs-title"
        className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-xl border border-white/10 bg-navy-900 p-4 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="notif-prefs-title"
              className="text-base font-semibold text-white"
            >
              Preferências de notificações
            </h2>
            <p className="mt-0.5 text-xs text-navy-100/50">
              Vale só para você. Avisos críticos do sistema não podem ser
              desligados.
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Fechar preferências"
            className="rounded-md p-1.5 text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-3 divide-y divide-white/5">
          {items === null && !error && (
            <p className="py-6 text-center text-sm text-navy-100/40">
              Carregando…
            </p>
          )}
          {items?.map((item) => {
            const labelId = `notif-pref-${item.key}`;
            return (
              <div
                key={item.key}
                className="flex items-start justify-between gap-3 py-3"
              >
                <div className="min-w-0">
                  <p id={labelId} className="text-sm font-medium text-white">
                    {item.label}
                  </p>
                  <p className="mt-0.5 text-xs text-navy-100/50">
                    {item.description}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={item.enabled}
                  aria-labelledby={labelId}
                  disabled={saving === item.key}
                  onClick={() => toggle(item.key, !item.enabled)}
                  className={cn(
                    "relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 disabled:opacity-60",
                    item.enabled ? "bg-cyan-500" : "bg-white/15",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white transition-transform",
                      item.enabled && "translate-x-5",
                    )}
                  />
                </button>
              </div>
            );
          })}
        </div>

        {error && (
          <p role="alert" className="mt-2 text-xs text-rose-300">
            {error}
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}
