"use client";

import { useEffect, useState } from "react";
import { Loader2, ListChecks } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import type { ChecklistTemplateDTO } from "@backend/lib/checklist-templates/types";
import type { ChecklistItem } from "@backend/lib/tarefas/types";
import type { SpaceAccent } from "@backend/lib/spaces/config";
import { resolveTemplateVariables } from "@backend/lib/templates/resolver";
import type { TemplateVariableContext } from "@backend/lib/templates/registry";

/**
 * Escolher um modelo de checklist e aplicá-lo à tarefa em edição. "Substituir"
 * troca o checklist atual (com confirmação, se já houver itens); "Adicionar"
 * anexa os itens do modelo ao fim, preservando os que já existem.
 */
export function ChecklistTemplatePicker({
  hasExistingItems,
  accent,
  context,
  onApply,
  onClose,
}: {
  hasExistingItems: boolean;
  accent: SpaceAccent;
  /** Contexto de variáveis dinâmicas (§7) — reaproveita o que o formulário de
   *  tarefa já tem em mãos neste momento (título/prazo/etc. digitados até
   *  agora, usuário logado, espaço ativo). Sem fetch/join novo. */
  context: TemplateVariableContext;
  onApply: (items: ChecklistItem[], mode: "replace" | "append") => void;
  onClose: () => void;
}) {
  const [templates, setTemplates] = useState<ChecklistTemplateDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [ref, setRef] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/painel/checklist-templates")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const list = (j?.templates ?? []) as ChecklistTemplateDTO[];
        setTemplates(list);
        setRef(list[0]?.ref ?? null);
      })
      .finally(() => setLoading(false));
  }, []);

  const selected = templates.find((t) => t.ref === ref) ?? null;

  const apply = (mode: "replace" | "append") => {
    if (!selected) return;
    setApplyError(null);

    // Resolve TODOS os itens antes de aplicar qualquer um — tudo-ou-nada:
    // se um item tiver variável sem valor disponível, nada é aplicado (nunca
    // grava `{{...}}` literal nem apaga o item, §7).
    const resolved: ChecklistItem[] = [];
    for (const item of selected.items) {
      const result = resolveTemplateVariables(item.text, context);
      if (!result.ok) {
        setApplyError(
          `Não deu pra aplicar "${item.text}": ${result.errors.map((e) => e.message).join(" ")}`,
        );
        return;
      }
      resolved.push({ text: result.text, done: false });
    }

    if (mode === "replace" && hasExistingItems) {
      const ok = confirm(
        "Isso substitui todos os itens do checklist atual. Continuar?",
      );
      if (!ok) return;
    }
    onApply(resolved, mode);
    onClose();
  };

  return (
    <Modal title="Usar modelo de checklist" onClose={onClose}>
      {loading ? (
        <p className="py-6 text-center text-sm text-navy-100/40">
          Carregando modelos...
        </p>
      ) : templates.length === 0 ? (
        <p className="py-6 text-center text-sm text-navy-100/40">
          Nenhum modelo disponível ainda.
        </p>
      ) : (
        <div className="space-y-4">
          <div className="grid max-h-[40vh] grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
            {templates.map((t) => {
              const active = t.ref === ref;
              return (
                <button
                  type="button"
                  key={t.ref}
                  onClick={() => {
                    setRef(t.ref);
                    setApplyError(null);
                  }}
                  className={`rounded-xl border p-3 text-left transition-colors ${
                    active
                      ? "border-emerald-400/70 bg-emerald-400/10"
                      : "border-white/10 hover:border-white/20"
                  }`}
                >
                  <p className="text-sm font-semibold text-white">
                    {t.name}
                    {t.builtin && (
                      <span className="ml-2 rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium uppercase text-navy-100/50">
                        pronto
                      </span>
                    )}
                  </p>
                  {t.description && (
                    <p className="mt-0.5 text-xs text-navy-100/50">
                      {t.description}
                    </p>
                  )}
                  <p className="mt-1.5 text-[11px] text-navy-100/40">
                    {t.items.length} item(ns)
                  </p>
                </button>
              );
            })}
          </div>

          {selected && (
            <div className="rounded-lg border border-white/5 bg-white/[.02] p-3">
              <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-navy-100/40">
                <ListChecks className="h-3 w-3" />
                Itens do modelo
              </p>
              <ul className="space-y-0.5 text-xs text-navy-100/60">
                {selected.items.map((it, i) => (
                  <li key={i}>• {it.text}</li>
                ))}
              </ul>
            </div>
          )}

          {applyError && (
            <p className="rounded-lg border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-300">
              {applyError}
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:bg-white/5"
            >
              Cancelar
            </button>
            {hasExistingItems && (
              <button
                type="button"
                disabled={!selected}
                onClick={() => apply("append")}
                className="rounded-lg border border-white/10 px-4 py-2 text-sm font-medium text-navy-100/80 transition-colors hover:bg-white/5 disabled:opacity-50"
              >
                Adicionar aos atuais
              </button>
            )}
            <button
              type="button"
              disabled={!selected || loading}
              onClick={() => apply("replace")}
              className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-60`}
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              {hasExistingItems ? "Substituir checklist" : "Aplicar modelo"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
