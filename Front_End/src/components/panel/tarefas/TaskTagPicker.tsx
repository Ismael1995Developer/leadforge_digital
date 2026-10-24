"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, X, Check, Search } from "lucide-react";
import type { TaskTagDTO } from "@backend/lib/tarefas/tags/types";

/**
 * Seletor de etiquetas — multi-select pesquisável (§9), substitui o antigo
 * texto-livre + Enter. Reaproveita o catálogo real (`TaskTag`, cor validada
 * por allowlist no backend — nunca CSS arbitrário aqui) em vez de inventar
 * outro formato de etiqueta; "Criar" só insere no MESMO catálogo.
 */
export function TaskTagPicker({
  selected,
  onChange,
}: {
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const [catalog, setCatalog] = useState<TaskTagDTO[]>([]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch("/api/painel/tarefas/tags")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setCatalog(j?.tags ?? []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onClickOutside = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [open]);

  const colorOf = (name: string) => catalog.find((t) => t.name === name)?.color;

  const toggle = (name: string) => {
    onChange(
      selected.includes(name)
        ? selected.filter((t) => t !== name)
        : [...selected, name],
    );
  };

  const filtered = catalog.filter((t) =>
    t.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const exactMatch = catalog.some(
    (t) => t.name.toLowerCase() === query.trim().toLowerCase(),
  );
  // Etiqueta legada (já em `selected`, ex.: Task antiga) pode não ter linha
  // no catálogo ainda — sem checar `selected` aqui, "Criar" reaparecia pra um
  // nome já selecionado, e criar duplicava em `onChange` (["Urgente",
  // "Urgente"]). As duas fontes (catálogo e seleção atual) contam como
  // "já existe" pra decidir se ainda faz sentido oferecer criar.
  const alreadySelected = selected.some(
    (name) => name.toLowerCase() === query.trim().toLowerCase(),
  );
  const canCreate = query.trim().length > 0 && !exactMatch && !alreadySelected;

  const createAndSelect = async () => {
    const name = query.trim();
    if (!name || creating) return;
    setCreating(true);
    try {
      const res = await fetch("/api/painel/tarefas/tags", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (res.ok) {
        const { tag } = await res.json();
        // POST é idempotente por nome — pode devolver uma linha que o
        // catálogo local já tinha (ex.: fetch inicial concorrente). Nunca
        // duplica o catálogo local, e nunca readiciona a `selected` um nome
        // que já está lá (mesma etiqueta legada do comentário acima).
        setCatalog((prev) =>
          prev.some((t) => t.id === tag.id) ? prev : [...prev, tag],
        );
        if (!selected.some((s) => s.toLowerCase() === tag.name.toLowerCase())) {
          onChange([...selected, tag.name]);
        }
        setQuery("");
      }
    } finally {
      setCreating(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="flex flex-wrap items-center gap-1.5">
        {selected.map((name) => {
          const color = colorOf(name);
          return (
            <span
              key={name}
              className="inline-flex items-center gap-1 rounded-full border px-2 py-1 text-xs"
              style={
                color
                  ? {
                      borderColor: `${color}60`,
                      backgroundColor: `${color}1a`,
                      color,
                    }
                  : {
                      borderColor: "rgba(255,255,255,0.1)",
                      color: "rgb(203 213 225 / 0.7)",
                    }
              }
            >
              {name}
              <button
                type="button"
                onClick={() => toggle(name)}
                aria-label={`Remover etiqueta ${name}`}
                className="opacity-60 hover:opacity-100"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          );
        })}

        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="inline-flex items-center gap-1 rounded-full border border-dashed border-white/15 px-2 py-1 text-xs text-navy-100/50 transition-colors hover:border-white/30 hover:text-white"
        >
          <Plus className="h-3 w-3" />
          adicionar
        </button>
      </div>

      {open && (
        <div className="absolute left-0 top-full z-20 mt-1.5 w-72 rounded-xl border border-white/10 bg-navy-900 shadow-2xl">
          <div className="flex items-center gap-2 border-b border-white/5 px-3 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-navy-100/30" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && canCreate) {
                  e.preventDefault();
                  createAndSelect();
                }
              }}
              placeholder="Buscar ou criar etiqueta..."
              className="w-full bg-transparent text-xs text-white placeholder:text-navy-100/30 focus:outline-none"
            />
          </div>
          <div className="max-h-56 overflow-y-auto p-1.5">
            {filtered.length === 0 && !canCreate && (
              <p className="p-2 text-center text-xs text-navy-100/30">
                Nenhuma etiqueta encontrada.
              </p>
            )}
            {filtered.map((t) => {
              const isSelected = selected.includes(t.name);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => toggle(t.name)}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-navy-100/80 hover:bg-white/5"
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: t.color }}
                  />
                  <span className="flex-1 truncate">{t.name}</span>
                  {isSelected && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                  )}
                </button>
              );
            })}
            {canCreate && (
              <button
                type="button"
                onClick={createAndSelect}
                disabled={creating}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-60"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                Criar &ldquo;{query.trim()}&rdquo;
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
