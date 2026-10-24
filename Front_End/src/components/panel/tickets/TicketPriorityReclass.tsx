"use client";

/**
 * Reclassificação de prioridade — 2C, etapa 9 (`docs/tickets-2c-fila-sla.md`,
 * seções 3.2, 3.4, 3.8; D9). Completa o que a etapa 5 deixou provisório
 * (ver o comentário em `TicketDetailModal.test.tsx`, "item 2"): motivo
 * obrigatório e efeito no SLA visível, num formulário PRÓPRIO — separado do
 * "Salvar" geral de status/notas, que nunca mais leva `priority`.
 *
 * Ação isolada de propósito: o PATCH desta ação carrega SÓ
 * `{ priority, priorityChangeReason }`, nunca junto de status/notas. Isso é
 * o que faz "não reenviar `priority` quando não muda" valer estruturalmente
 * — o botão fica desabilitado (e a função não roda) enquanto o seletor
 * aponta para o valor já gravado.
 *
 * Só admin (D9) — quem não é admin vê a prioridade como texto, nunca o
 * formulário. Esconder não é o controle de acesso (a rota recusa 403 de
 * qualquer forma); é para não oferecer um formulário que o servidor recusa.
 */

import { useState } from "react";
import { AlertTriangle, Check, Loader2 } from "lucide-react";
import { PRIORITIES, PRIORITY_LABELS } from "@backend/lib/tarefas/types";
import type { Priority } from "@backend/lib/tarefas/types";
import type { TicketDTO } from "@backend/lib/tickets/types";

const MIN_REASON_LENGTH = 5;

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-emerald-400/60 focus:outline-none focus:ring-1 focus:ring-emerald-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function TicketPriorityReclass({
  ticket,
  canReclassify,
  onReclassified,
}: {
  ticket: TicketDTO;
  canReclassify: boolean;
  /** Chamado com a prioridade (e o resto) já atualizado — quem chama decide
   *  o que fazer (o modal recarrega o bloco de Fila e SLA por cima). */
  onReclassified: (updated: TicketDTO) => void;
}) {
  const [priority, setPriority] = useState<Priority>(ticket.priority);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!canReclassify) {
    return (
      <div>
        <p className={labelCls}>Prioridade (aprovada)</p>
        <p className="text-sm text-white">{PRIORITY_LABELS[ticket.priority]}</p>
      </div>
    );
  }

  const changed = priority !== ticket.priority;
  const reasonOk = reason.trim().length >= MIN_REASON_LENGTH;
  const canSubmit = changed && reasonOk && !saving;

  async function submit() {
    if (!changed) return; // nunca reenvia `priority` sem mudança real
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/painel/tickets/${ticket.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          priority,
          priorityChangeReason: reason.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || "Não foi possível reclassificar.");
        return;
      }
      setReason("");
      onReclassified(json.ticket as TicketDTO);
    } catch {
      setError("Falha de conexão. A prioridade não foi alterada.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <label htmlFor="ticket-priority-reclass" className={labelCls}>
        Prioridade (aprovada)
      </label>
      <select
        id="ticket-priority-reclass"
        className={inputCls}
        value={priority}
        onChange={(e) => setPriority(e.target.value as Priority)}
      >
        {PRIORITIES.map((p) => (
          <option key={p} value={p}>
            {PRIORITY_LABELS[p]}
          </option>
        ))}
      </select>

      {changed && (
        <div className="mt-2 space-y-2 rounded-lg border border-amber-500/20 bg-amber-500/5 p-2.5">
          <label htmlFor="ticket-priority-reason" className={labelCls}>
            Motivo da mudança (mínimo {MIN_REASON_LENGTH} caracteres — fica na
            trilha do chamado)
          </label>
          <textarea
            id="ticket-priority-reason"
            className={`${inputCls} min-h-[56px] resize-y`}
            value={reason}
            maxLength={1000}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Por que a prioridade está mudando agora."
          />
          {error && (
            <p className="flex items-center gap-1.5 text-xs text-red-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {error}
            </p>
          )}
          <button
            type="button"
            onClick={submit}
            disabled={!canSubmit}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-navy-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            )}
            Salvar prioridade
          </button>
        </div>
      )}
    </div>
  );
}
