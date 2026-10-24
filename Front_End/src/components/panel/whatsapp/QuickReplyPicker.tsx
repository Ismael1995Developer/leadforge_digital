"use client";

import { useEffect, useRef, useState } from "react";
import { Zap } from "lucide-react";
import type { SpaceId } from "@backend/lib/spaces/config";
import type { QuickReplyDTO } from "@backend/lib/whatsapp/quick-replies/types";

/** Botão + popover de atalhos de mensagem rápida do espaço da conta ativa. */
export function QuickReplyPicker({
  account,
  onPick,
}: {
  account: SpaceId;
  onPick: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<QuickReplyDTO[]>([]);
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  // Recarrega ao abrir (e sempre que trocar de conta).
  useEffect(() => {
    setLoaded(false);
  }, [account]);

  useEffect(() => {
    if (!open || loaded) return;
    let active = true;
    fetch(`/api/painel/whatsapp/quick-replies?space=${account}`)
      .then((r) => (r.ok ? r.json() : { quickReplies: [] }))
      .then((j) => {
        if (active) {
          setItems(j.quickReplies ?? []);
          setLoaded(true);
        }
      })
      .catch(() => active && setLoaded(true));
    return () => {
      active = false;
    };
  }, [open, loaded, account]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Atalhos de mensagem"
        aria-label="Atalhos de mensagem"
        className="rounded-lg p-2 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
      >
        <Zap className="h-5 w-5" />
      </button>

      {open && (
        <div className="absolute bottom-full left-0 mb-2 max-h-72 w-72 overflow-y-auto rounded-xl border border-white/10 bg-navy-900 p-1.5 shadow-2xl">
          {!loaded ? (
            <p className="px-2 py-3 text-xs text-navy-100/40">Carregando…</p>
          ) : items.length === 0 ? (
            <p className="px-2 py-3 text-xs text-navy-100/40">
              Nenhum atalho. Crie em Configurações.
            </p>
          ) : (
            items.map((q) => (
              <button
                key={q.id}
                type="button"
                onClick={() => {
                  onPick(q.text);
                  setOpen(false);
                }}
                className="flex w-full flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-white/5"
              >
                <span className="flex items-center gap-2 text-xs font-medium text-white">
                  {q.title}
                  {q.shortcut && (
                    <span className="rounded bg-white/10 px-1 text-[10px] text-navy-100/50">
                      {q.shortcut}
                    </span>
                  )}
                </span>
                <span className="truncate text-[11px] text-navy-100/50">
                  {q.text}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
