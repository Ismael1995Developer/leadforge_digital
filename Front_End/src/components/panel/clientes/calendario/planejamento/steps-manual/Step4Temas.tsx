"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Star, Trash2 } from "lucide-react";
import { FORMAT_OPTIONS } from "@backend/lib/planejamento-editorial/types";
import type { ManualTemasAnswers } from "@backend/lib/planejamento-editorial/manual-types";
import type { ThemeInput } from "@backend/lib/planejamento-editorial/theme-assignment";
import { inputCls } from "../formClasses";

interface Step4Props {
  value: Partial<ManualTemasAnswers>;
  pillars: string[];
  onChange: (value: Partial<ManualTemasAnswers>) => void;
}

function newTheme(): ThemeInput {
  return { id: crypto.randomUUID(), text: "", mandatory: false };
}

export function Step4Temas({ value, pillars, onChange }: Step4Props) {
  const themes = value.themes ?? [];
  const [draft, setDraft] = useState("");

  const setThemes = (next: ThemeInput[]) => onChange({ themes: next });

  const addTheme = () => {
    if (!draft.trim()) return;
    setThemes([...themes, { ...newTheme(), text: draft.trim() }]);
    setDraft("");
  };

  const updateTheme = (id: string, patch: Partial<ThemeInput>) => {
    setThemes(themes.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  };

  const removeTheme = (id: string) =>
    setThemes(themes.filter((t) => t.id !== id));

  const move = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= themes.length) return;
    const next = [...themes];
    [next[index], next[target]] = [next[target]!, next[index]!];
    setThemes(next);
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-navy-100/50">
        Sem IA, os temas são escritos por você — use exatamente o texto que quer
        ver no planejamento. Publicações sem tema suficiente recebem um
        placeholder marcado como &quot;Pendente de conteúdo&quot;.
      </p>

      <div className="flex gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Ex.: Lavagem completa, Promoção do mês…"
          className={inputCls}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addTheme();
            }
          }}
        />
        <button
          type="button"
          onClick={addTheme}
          className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-sm text-navy-100/70 hover:bg-white/5 hover:text-white"
        >
          <Plus className="h-4 w-4" />
          Adicionar
        </button>
      </div>

      <div className="space-y-2">
        {themes.map((theme, index) => (
          <div
            key={theme.id}
            className="rounded-lg border border-white/10 bg-white/5 p-3"
          >
            <div className="mb-2 flex items-center gap-2">
              <input
                value={theme.text}
                onChange={(e) =>
                  updateTheme(theme.id, { text: e.target.value })
                }
                className={`${inputCls} flex-1`}
              />
              <button
                type="button"
                onClick={() => move(index, -1)}
                disabled={index === 0}
                aria-label="Mover para cima"
                className="rounded p-1.5 text-navy-100/40 hover:bg-white/10 hover:text-white disabled:opacity-30"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => move(index, 1)}
                disabled={index === themes.length - 1}
                aria-label="Mover para baixo"
                className="rounded p-1.5 text-navy-100/40 hover:bg-white/10 hover:text-white disabled:opacity-30"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  updateTheme(theme.id, { mandatory: !theme.mandatory })
                }
                aria-label="Marcar como obrigatório"
                title="Obrigatório"
                className={`rounded p-1.5 ${theme.mandatory ? "text-amber-300" : "text-navy-100/30"} hover:bg-white/10`}
              >
                <Star
                  className="h-3.5 w-3.5"
                  fill={theme.mandatory ? "currentColor" : "none"}
                />
              </button>
              <button
                type="button"
                onClick={() => removeTheme(theme.id)}
                aria-label="Remover tema"
                className="rounded p-1.5 text-navy-100/30 hover:bg-white/10 hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <select
                value={theme.pillar ?? ""}
                onChange={(e) =>
                  updateTheme(theme.id, { pillar: e.target.value || undefined })
                }
                className={`${inputCls} text-xs`}
              >
                <option value="">Qualquer pilar</option>
                {pillars.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <select
                value={theme.format ?? "any"}
                onChange={(e) =>
                  updateTheme(theme.id, {
                    format:
                      e.target.value === "any"
                        ? undefined
                        : (e.target.value as ThemeInput["format"]),
                  })
                }
                className={`${inputCls} text-xs`}
              >
                <option value="any">Qualquer formato</option>
                {FORMAT_OPTIONS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
              <input
                value={theme.relatedProduct ?? ""}
                onChange={(e) =>
                  updateTheme(theme.id, {
                    relatedProduct: e.target.value || undefined,
                  })
                }
                placeholder="Produto/serviço"
                className={`${inputCls} text-xs`}
              />
              <input
                type="number"
                min={1}
                value={theme.maxUses ?? ""}
                onChange={(e) =>
                  updateTheme(theme.id, {
                    maxUses: Number(e.target.value) || undefined,
                  })
                }
                placeholder="Máx. usos"
                className={`${inputCls} text-xs`}
              />
            </div>
          </div>
        ))}
        {themes.length === 0 && (
          <p className="py-4 text-center text-xs text-navy-100/40">
            Nenhum tema adicionado ainda — tudo bem, os espaços sem tema viram
            &quot;Pendente de conteúdo&quot; pra você preencher depois.
          </p>
        )}
      </div>
    </div>
  );
}
