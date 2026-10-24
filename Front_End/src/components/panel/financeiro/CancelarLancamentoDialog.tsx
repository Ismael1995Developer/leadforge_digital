"use client";

import { useState } from "react";
import { Modal } from "@frontend/components/panel/Modal";
import { brl } from "@backend/lib/financeiro/format";
import type { InvoiceDTO } from "@backend/lib/financeiro/types";

/**
 * "Cancelar com motivo" — substitui o antigo "Excluir". Cancelamento lógico:
 * o lançamento fica no histórico com valores e datas de pagamento, registra
 * quem cancelou e quando, e só deixa de contar nos totais. Não reabre.
 */
export function CancelarLancamentoDialog({
  invoice,
  onClose,
  onDone,
}: {
  invoice: InvoiceDTO;
  onClose: () => void;
  onDone: (invoice: InvoiceDTO) => void;
}) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!reason.trim()) {
      setError("Informe o motivo do cancelamento.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/painel/financeiro/${invoice.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ canceled: true, cancelReason: reason.trim() }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) {
        setError(
          j?.issues?.[0]?.message ??
            j?.error ??
            "Não foi possível cancelar o lançamento.",
        );
        return;
      }
      onDone(j.invoice);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Cancelar lançamento" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="rounded-lg border border-white/10 bg-white/5 px-3 py-2">
          <p className="text-sm font-medium text-white">
            {invoice.description}
          </p>
          <p className="mt-0.5 text-xs text-navy-100/60">
            {brl.format(invoice.amount)}
          </p>
        </div>
        <p className="text-xs text-navy-100/60">
          O lançamento continua no histórico, com valores e datas de pagamento,
          e deixa de contar nos totais. Quem cancelou e quando ficam
          registrados. Um lançamento cancelado não pode ser reaberto.
        </p>
        <div>
          <label
            className="mb-1 block text-xs font-medium text-navy-100/60"
            htmlFor="cancel-reason"
          >
            Motivo *
          </label>
          <textarea
            id="cancel-reason"
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Ex.: a empresa não vai pagar este mês"
            className="w-full resize-none rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40"
          />
        </div>
        {error && (
          <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
          >
            Voltar
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-red-500/80 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-colors hover:bg-red-500 disabled:opacity-50"
          >
            {saving ? "Cancelando..." : "Cancelar lançamento"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
