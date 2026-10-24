"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Mail } from "lucide-react";
import type { TicketOpeningEmailDTO } from "@backend/lib/tickets/types";

function quando(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });
}

/**
 * Como foi o aviso de "nova OS" à equipe — e o reenvio, quando falhou.
 *
 * Existe porque o envio acontece em segundo plano, depois de a OS já ter sido
 * criada: se o SMTP recusa, ninguém está olhando. Sem isto, "a equipe não foi
 * avisada" só apareceria quando alguém reclamasse do prazo de triagem
 * estourado.
 *
 * O botão só existe quando há o que reenviar (FAILED ou SKIPPED). Com o aviso
 * já enviado não há reenvio: o servidor também recusa duplicar, mas oferecer
 * o botão convidaria o clique.
 */
export function OpeningEmailStatus({
  ticketId,
  state: initial,
  canResend,
}: {
  ticketId: string;
  state: TicketOpeningEmailDTO | null;
  canResend: boolean;
}) {
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // O detalhe chega depois do modal abrir; o estado inicial pode ser nulo.
  useEffect(() => setState(initial), [initial]);

  if (!state) return null;

  async function resend() {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/painel/tickets/${encodeURIComponent(ticketId)}/reenviar-abertura`,
        { method: "POST" },
      );
      const json = await res.json().catch(() => ({}));
      setFeedback({
        ok: res.ok && json.ok !== false,
        text:
          json.message ||
          json.error ||
          (res.ok ? "Aviso reenviado." : "Não foi possível reenviar."),
      });
      // Relê o desfecho gravado — a tela mostra o que o servidor registrou.
      const fresh = await fetch(
        `/api/painel/tickets/${encodeURIComponent(ticketId)}`,
      )
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      if (fresh?.ticket?.openingEmail) setState(fresh.ticket.openingEmail);
    } catch {
      setFeedback({
        ok: false,
        text: "Não foi possível falar com o servidor. Tente de novo.",
      });
    } finally {
      setBusy(false);
    }
  }

  if (state.status === "SENT") {
    return (
      <p className="flex items-center gap-1.5 text-[11px] text-navy-100/40">
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" aria-hidden />
        Aviso de abertura enviado à equipe em {quando(state.sentAt)}.
      </p>
    );
  }

  if (state.status === "PENDING") {
    return (
      <p className="flex items-center gap-1.5 text-[11px] text-navy-100/40">
        <Mail className="h-3.5 w-3.5" aria-hidden />
        Aviso de abertura em andamento.
      </p>
    );
  }

  const falhou = state.status === "FAILED";
  return (
    <div
      role="status"
      className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-3"
    >
      <p className="flex items-start gap-2 text-xs text-amber-100">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>
          <strong>
            {falhou
              ? "O aviso de abertura não chegou à equipe."
              : "O aviso de abertura não foi enviado."}
          </strong>{" "}
          {state.lastError}
          {falhou && state.attempts > 0
            ? ` (${state.attempts} tentativa${state.attempts > 1 ? "s" : ""})`
            : ""}
        </span>
      </p>
      {canResend && (
        <button
          type="button"
          onClick={resend}
          disabled={busy}
          className="mt-2 inline-flex items-center gap-2 rounded-lg border border-amber-300/40 px-3 py-1.5 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-400/10 disabled:opacity-50"
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <Mail className="h-3.5 w-3.5" aria-hidden />
          )}
          {busy ? "Reenviando..." : "Reenviar aviso à equipe"}
        </button>
      )}
      {feedback && (
        <p
          className={`mt-2 text-xs ${feedback.ok ? "text-emerald-200" : "text-red-200"}`}
        >
          {feedback.text}
        </p>
      )}
    </div>
  );
}
