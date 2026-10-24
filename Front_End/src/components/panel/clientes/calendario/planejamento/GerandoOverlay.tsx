"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw, X } from "lucide-react";

const DEFAULT_PROGRESS_MESSAGES = [
  "Analisando contrato...",
  "Verificando datas sazonais...",
  "Distribuindo os conteúdos...",
  "Gerando ideias...",
  "Montando o calendário...",
  "Preparando a pré-visualização...",
];

const MESSAGE_INTERVAL_MS = 2800;

interface GerandoOverlayProps {
  status: "loading" | "error";
  errorMessage?: string;
  /** Mensagens rotativas do estado de carregamento — por padrão as do fluxo com IA; o fluxo sem IA passa as suas próprias (nunca "gerando ideias", já que não há IA envolvida). */
  messages?: string[];
  onRetry: () => void;
  onCancel: () => void;
}

/**
 * Estado de carregamento (chamada de IA ou cálculo do motor sem IA). Nunca
 * fica girando pra sempre: o chamador (WizardShell/WizardShellManual) sempre
 * encerra `status:"loading"` num tempo máximo e transiciona pra `"error"` com
 * mensagem + retry.
 */
export function GerandoOverlay({
  status,
  errorMessage,
  messages = DEFAULT_PROGRESS_MESSAGES,
  onRetry,
  onCancel,
}: GerandoOverlayProps) {
  const [messageIndex, setMessageIndex] = useState(0);

  useEffect(() => {
    if (status !== "loading") return;
    const interval = setInterval(() => {
      setMessageIndex((i) => (i + 1) % messages.length);
    }, MESSAGE_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [status, messages.length]);

  if (status === "error") {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-16 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-red-500/10 text-red-400">
          <AlertTriangle className="h-7 w-7" />
        </div>
        <p className="max-w-sm text-sm text-navy-100/70">
          {errorMessage ?? "Não foi possível gerar o planejamento."}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onRetry}
            className="flex items-center gap-2 rounded-lg bg-gradient-to-br from-emerald-500 to-emerald-600 px-4 py-2 text-sm font-semibold text-white transition-transform hover:scale-[1.02] active:scale-95"
          >
            <RefreshCw className="h-4 w-4" />
            Tentar novamente
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
          >
            <X className="h-4 w-4" />
            Cancelar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center gap-4 py-16 text-center">
      <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
      <p className="text-sm font-medium text-white">{messages[messageIndex]}</p>
      <p className="text-xs text-navy-100/40">Isso pode levar até 2 minutos.</p>
    </div>
  );
}
