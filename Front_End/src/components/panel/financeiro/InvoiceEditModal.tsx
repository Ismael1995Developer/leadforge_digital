"use client";

/**
 * Modal "Editar lançamento" — formulário, "Cancelar com motivo" e exclusão
 * lógica com confirmação. Extraído do `FinanceiroPanel` (Feature-007) para o
 * Financeiro Pessoal e os Gastos Variáveis usarem a mesma peça: os dois editam
 * o mesmo `Invoice`, pelas mesmas rotas.
 */

import { useState } from "react";
import { Ban, Trash2 } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { InvoiceForm } from "./InvoiceForm";
import { CancelarLancamentoDialog } from "./CancelarLancamentoDialog";
import type { InvoiceDTO } from "@backend/lib/financeiro/types";

export function InvoiceEditModal({
  invoice,
  canDelete,
  categories,
  showClientField,
  initialConfirmDelete = false,
  onClose,
  onChanged,
}: {
  invoice: InvoiceDTO;
  /** Vem do servidor (`canDelete` da listagem); o DELETE confere de novo. */
  canDelete: boolean;
  categories?: string[];
  showClientField?: boolean;
  /** Abre direto na confirmação de exclusão (botão Excluir da tabela). */
  initialConfirmDelete?: boolean;
  onClose: () => void;
  /** Salvou, cancelou ou excluiu: quem abriu fecha e recarrega. */
  onChanged: () => void;
}) {
  const [cancelling, setCancelling] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(
    initialConfirmDelete && canDelete,
  );
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Exclusão lógica: some da lista e dos indicadores, e fica na auditoria.
  const deleteInvoice = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/painel/financeiro/${invoice.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        setDeleteError(j?.error || "Não foi possível excluir o lançamento.");
        return;
      }
      onChanged();
    } catch {
      setDeleteError("Sem resposta do servidor.");
    } finally {
      setDeleting(false);
    }
  };

  if (cancelling) {
    return (
      <CancelarLancamentoDialog
        invoice={invoice}
        onClose={() => setCancelling(false)}
        onDone={onChanged}
      />
    );
  }

  return (
    <Modal title="Editar lançamento" onClose={onClose}>
      {(invoice.status !== "CANCELLED" || canDelete) && (
        <div className="mb-3 flex flex-wrap justify-end gap-2">
          {invoice.status !== "CANCELLED" && (
            <button
              type="button"
              onClick={() => setCancelling(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
            >
              <Ban className="h-3.5 w-3.5" />
              Cancelar com motivo
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              onClick={() => {
                setConfirmDelete(true);
                setDeleteError(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
          )}
        </div>
      )}
      {confirmDelete && (
        <div
          role="alert"
          className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-100"
        >
          <p>
            Excluir <strong>{invoice.description}</strong>? O lançamento some da
            lista e deixa de contar nos indicadores. A exclusão fica registrada
            na auditoria.
          </p>
          {deleteError && (
            <p className="mt-2 text-xs text-red-200">{deleteError}</p>
          )}
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              disabled={deleting}
              className="rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 disabled:opacity-50"
            >
              Voltar
            </button>
            <button
              type="button"
              onClick={deleteInvoice}
              disabled={deleting}
              className="rounded-lg bg-red-500/80 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-500 disabled:opacity-50"
            >
              {deleting ? "Excluindo…" : "Confirmar exclusão"}
            </button>
          </div>
        </div>
      )}
      <InvoiceForm
        initial={invoice}
        categories={categories}
        showClientField={showClientField}
        onCancel={onClose}
        onSuccess={onChanged}
      />
    </Modal>
  );
}
