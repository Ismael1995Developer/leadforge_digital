"use client";

import { useState } from "react";
import { Ban, Loader2 } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";

/**
 * Confirmação de "Cancelar reunião" — ação distinta de fechar/minimizar a
 * sala ou de "Encerrar reunião" (essa gera tarefas; cancelar nunca gera).
 * O tempo já registrado é preservado pelo backend (`cancelMeeting`); esta
 * tela só confirma a intenção e mostra o resultado.
 */
export function CancelMeetingModal({
  meetingId,
  onBack,
  onCancelled,
}: {
  meetingId: string;
  onBack: () => void;
  onCancelled: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/painel/reunioes/${meetingId}/cancelar`, {
        method: "POST",
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j.error ?? "Não foi possível cancelar a reunião.");
        return;
      }
      onCancelled();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Cancelar esta reunião?"
      onClose={onBack}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onBack}
            disabled={saving}
            className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:bg-white/5 disabled:opacity-60"
          >
            Voltar
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-red-500/90 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-colors hover:bg-red-500 disabled:opacity-60"
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Ban className="h-4 w-4" />
            )}
            Cancelar reunião
          </button>
        </div>
      }
    >
      <div className="space-y-2">
        <p className="text-sm text-navy-100/70">
          O tempo já registrado será preservado.
        </p>
        <p className="text-sm text-navy-100/70">
          Nenhuma tarefa ou planejamento será gerado.
        </p>
        {error && <p className="text-sm text-red-400">{error}</p>}
      </div>
    </Modal>
  );
}
