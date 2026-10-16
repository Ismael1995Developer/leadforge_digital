"use client";

/**
 * "Iniciar teste" — negócio convertido em Aquisição Digital, parado em
 * "Checkout iniciado". O servidor define dias, datas e etapa; aqui só se
 * confirma. Depois do teste, o ciclo de vida emite a 1ª cobrança sozinho.
 */

import { useState } from "react";
import { Loader2, PlayCircle } from "lucide-react";

export function StartAcquisitionTrial({
  dealId,
  onStarted,
}: {
  dealId: string;
  onStarted: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/painel/crm/${dealId}/iniciar-teste`, {
        method: "POST",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Não foi possível iniciar o teste.");
      }
      onStarted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao iniciar o teste.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/20 bg-emerald-500/5 px-3 py-2.5">
      <p className="text-xs text-emerald-100/80">
        O cliente está em &quot;Checkout iniciado&quot;. Inicie o teste grátis:
        a 1ª cobrança sai sozinha no fim do período.
      </p>
      <button
        type="button"
        onClick={() => void start()}
        disabled={busy}
        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/40 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/10 disabled:opacity-60"
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <PlayCircle className="h-4 w-4" />
        )}
        Iniciar teste
      </button>
      {error && (
        <p role="alert" className="w-full text-xs text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
