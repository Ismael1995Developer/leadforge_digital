"use client";

/**
 * Decisão do solicitante. O clique aqui é o gesto deliberado que a página
 * exige — por isso é POST, e não o próprio link do e-mail (ver a nota em
 * `api/chamados/aprovacao/route.ts` sobre prefetch de scanners).
 */

import { useState } from "react";
import { Check, Loader2, ThumbsDown, ThumbsUp } from "lucide-react";

type Decision = "APPROVED" | "REJECTED";

export function AprovacaoForm({
  token,
  preselect,
}: {
  token: string;
  preselect: Decision;
}) {
  const [decision, setDecision] = useState<Decision>(preselect);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<Decision | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/chamados/aprovacao", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, decision }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || "Não foi possível registrar a sua resposta.");
        return;
      }
      setDone(decision);
    } catch {
      setError("Falha de conexão. Tente novamente.");
    } finally {
      setSending(false);
    }
  }

  if (done) {
    return (
      <div className="text-center">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500">
          <Check className="h-8 w-8 text-navy-950" strokeWidth={3} />
        </div>
        <h1 className="text-xl font-bold text-white">
          {done === "APPROVED" ? "Execução aprovada" : "Solicitação recusada"}
        </h1>
        <p className="mx-auto mt-2 max-w-sm text-sm text-navy-100/60">
          {done === "APPROVED"
            ? "Obrigado! Nossa equipe já está liberada para executar. O faturamento considera as horas efetivamente executadas."
            : "Registramos a sua recusa e a execução não será iniciada. Se mudar de ideia, fale com a nossa equipe."}
        </p>
      </div>
    );
  }

  const optionCls = (active: boolean) =>
    `flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold transition-all ${
      active
        ? "border-emerald-400/70 bg-emerald-400/10 text-white"
        : "border-white/10 bg-navy-950/40 text-navy-100/60 hover:border-white/20"
    }`;

  return (
    <div>
      <h1 className="text-lg font-bold text-white">Confirme a sua resposta</h1>
      <p className="mt-2 text-sm text-navy-100/60">
        Os detalhes do chamado, a estimativa e o valor estão no e-mail que você
        recebeu. Escolha abaixo e confirme.
      </p>

      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          onClick={() => setDecision("APPROVED")}
          className={optionCls(decision === "APPROVED")}
          aria-pressed={decision === "APPROVED"}
        >
          <ThumbsUp className="h-4 w-4" />
          Aprovar execução
        </button>
        <button
          type="button"
          onClick={() => setDecision("REJECTED")}
          className={optionCls(decision === "REJECTED")}
          aria-pressed={decision === "REJECTED"}
        >
          <ThumbsDown className="h-4 w-4" />
          Rejeitar
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300"
        >
          {error}
        </div>
      )}

      <button
        type="button"
        onClick={submit}
        disabled={sending}
        className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 py-3 text-sm font-semibold text-navy-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {sending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Enviando…
          </>
        ) : (
          <>Confirmar {decision === "APPROVED" ? "aprovação" : "recusa"}</>
        )}
      </button>
      <p className="mt-3 text-center text-[11px] text-navy-100/30">
        Esta resposta pode ser enviada uma única vez.
      </p>
    </div>
  );
}
