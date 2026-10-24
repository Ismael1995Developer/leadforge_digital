"use client";

import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { Tag, Copy, Check } from "lucide-react";
import {
  CATEGORY_LABELS,
  variablesForCategories,
  type VariableCategory,
} from "@backend/lib/templates/registry";

interface TemplateVariablePickerProps {
  /** Categorias disponíveis NESTE fluxo (§3) — nunca mostra o que o
   *  contexto atual não consegue resolver. `date` sempre aparece. */
  categories: VariableCategory[];
  /** Campo onde inserir o placeholder no cursor atual. */
  inputRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  value: string;
  onChange: (next: string) => void;
  label?: string;
  /** Ícone sem texto — pra caber junto de cada linha de item/pergunta numa
   *  lista. Nome acessível continua "Inserir variável" via `aria-label`. */
  compact?: boolean;
}

/**
 * Botão "Inserir variável" + seletor agrupado por categoria (§4). Insere o
 * placeholder no cursor atual do campo (`inputRef`) — copiar pro clipboard é
 * uma ação secundária por item, nunca o único jeito de usar a variável.
 * Genérico: usado tanto nos editores visuais quanto dentro do
 * `AdvancedJsonEditor` (o valor ali é sempre string, dentro do textarea).
 */
export function TemplateVariablePicker({
  categories,
  inputRef,
  value,
  onChange,
  label = "Inserir variável",
  compact = false,
}: TemplateVariablePickerProps) {
  const [open, setOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClickOutside = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [open]);

  const grouped = variablesForCategories(categories);
  const orderedCategories = (Object.keys(grouped) as VariableCategory[]).sort();

  const insert = (key: string) => {
    const placeholder = `{{${key}}}`;
    const el = inputRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    onChange(value.slice(0, start) + placeholder + value.slice(end));
    setOpen(false);
    requestAnimationFrame(() => {
      if (!el) return;
      const pos = start + placeholder.length;
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };

  const copy = async (key: string) => {
    try {
      await navigator.clipboard.writeText(`{{${key}}}`);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // clipboard indisponível (ex.: contexto sem permissão) — ação
      // secundária, não crítica; inserir no cursor continua funcionando.
    }
  };

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={label}
        title={label}
        className={
          compact
            ? "rounded p-1 text-navy-100/40 transition-colors hover:bg-white/5 hover:text-white"
            : "inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
        }
      >
        <Tag className="h-3.5 w-3.5" />
        {!compact && label}
      </button>

      {open && (
        <div className="absolute left-0 top-full z-20 mt-1 max-h-72 w-72 overflow-y-auto rounded-xl border border-white/10 bg-navy-900 p-2 shadow-2xl">
          {orderedCategories.length === 0 ? (
            <p className="p-2 text-xs text-navy-100/40">
              Nenhuma variável disponível aqui.
            </p>
          ) : (
            orderedCategories.map((cat) => (
              <div key={cat} className="mb-2 last:mb-0">
                <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-navy-100/40">
                  {CATEGORY_LABELS[cat]}
                </p>
                {grouped[cat]!.map((v) => (
                  <div
                    key={v.key}
                    className="group flex items-center gap-1 rounded-lg px-2 py-1.5 hover:bg-white/5"
                  >
                    <button
                      type="button"
                      onClick={() => insert(v.key)}
                      className="flex-1 truncate text-left text-xs text-navy-100/80 hover:text-white"
                      title={`{{${v.key}}}`}
                    >
                      {v.label}
                    </button>
                    <button
                      type="button"
                      onClick={() => copy(v.key)}
                      title={`Copiar placeholder {{${v.key}}}`}
                      className="rounded p-1 text-navy-100/30 opacity-0 transition-opacity hover:text-white group-hover:opacity-100"
                    >
                      {copiedKey === v.key ? (
                        <Check className="h-3 w-3 text-emerald-300" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                  </div>
                ))}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
