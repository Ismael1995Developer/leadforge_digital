"use client";

import { useEffect, useRef, useState } from "react";
import { Search, Smile } from "lucide-react";
import { EMOJIS } from "./emoji-data";

/** Botão + popover de emojis com busca simples por palavra-chave. */
export function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const q = query.trim().toLowerCase();
  const filtered = q ? EMOJIS.filter((item) => item.k.includes(q)) : EMOJIS;

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Emojis"
        aria-label="Emojis"
        className="rounded-lg p-2 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
      >
        <Smile className="h-5 w-5" />
      </button>

      {open && (
        <div className="absolute bottom-full left-0 mb-2 w-72 overflow-hidden rounded-xl border border-white/10 bg-navy-900 shadow-2xl">
          <div className="flex items-center gap-2 border-b border-white/10 px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-navy-100/30" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar emoji"
              className="w-full bg-transparent text-xs text-white placeholder:text-navy-100/30 focus:outline-none"
            />
          </div>
          <div className="grid max-h-56 grid-cols-8 gap-0.5 overflow-y-auto p-1.5">
            {filtered.length === 0 ? (
              <p className="col-span-8 px-2 py-3 text-center text-xs text-navy-100/40">
                Nenhum emoji encontrado.
              </p>
            ) : (
              filtered.map((item, i) => (
                <button
                  key={`${item.e}-${i}`}
                  type="button"
                  onClick={() => onPick(item.e)}
                  title={item.k.split(" ")[0]}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-lg transition-colors hover:bg-white/10"
                >
                  {item.e}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
