"use client";

import { useEffect } from "react";
import { X } from "lucide-react";

interface ModalProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  /** Rodapé opcional, fixo (nunca rola junto do corpo) — ex.: Cancelar/Aplicar,
   *  Voltar/Salvar. Ausente = comportamento idêntico a antes desta prop
   *  existir (card só com header + corpo). */
  footer?: React.ReactNode;
  /** Classes extras no card (raro precisar — todo modal atual usa o
   *  default). */
  contentClassName?: string;
}

/**
 * Modal simples para o painel (overlay escuro + card navy). Card = coluna
 * flex com teto real (`max-h-[calc(100dvh-*)]`, nunca maior que a viewport):
 * header e footer não encolhem (`shrink-0`), só o corpo rola
 * (`min-h-0 flex-1 overflow-y-auto`) — o scroll acontece DENTRO do card,
 * nunca depende do body/overlay crescer pra caber o conteúdo. Modal curto
 * continua exatamente igual a antes (corpo não preenchido não sobra vazio
 * nem aparece scrollbar à toa).
 */
export function Modal({
  title,
  onClose,
  children,
  footer,
  contentClassName = "",
}: ModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm sm:p-8"
      onClick={onClose}
    >
      <div
        className={`my-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-2xl flex-col rounded-2xl border border-white/10 bg-navy-900 shadow-2xl sm:max-h-[calc(100dvh-4rem)] ${contentClassName}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-6 py-4">
          <h2 className="text-lg font-bold text-white">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="rounded-lg p-1 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-6">{children}</div>
        {footer && (
          <div className="shrink-0 border-t border-white/10 px-6 py-4">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
