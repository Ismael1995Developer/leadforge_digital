"use client";

/**
 * Decisão do solicitante. O clique aqui é o gesto deliberado que a página
 * exige — por isso é POST, e não o próprio link do e-mail (ver a nota em
 * `api/chamados/aprovacao/route.ts` sobre prefetch de scanners).
 */

import { useMemo, useState } from "react";
import {
  CalendarClock,
  Check,
  Loader2,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";

type Decision = "APPROVED" | "REJECTED" | "DEFERRED";

/** Espelha `MIN_REASON_LENGTH` de `lib/tickets/approval-decision.ts`. */
const MIN_REASON = 5;

/** Amanhã em AAAA-MM-DD, no fuso de quem preenche — o `min` do campo. */
function amanha(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function AprovacaoForm({
  token,
  preselect,
}: {
  token: string;
  preselect: Decision;
}) {
  const [decision, setDecision] = useState<Decision>(preselect);
  const [reason, setReason] = useState("");
  const [deferredUntil, setDeferredUntil] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<Decision | null>(null);
  const [error, setError] = useState<string | null>(null);

  const minDate = useMemo(amanha, []);
  // Recusar e adiar exigem motivo; adiar exige data. O servidor recusa de
  // qualquer jeito (`normalizeClientDecision`) — travar o botão aqui é só
  // para a pessoa ver o que falta antes de gastar o link.
  const precisaMotivo = decision !== "APPROVED";
  const faltaMotivo = precisaMotivo && reason.trim().length < MIN_REASON;
  const faltaData = decision === "DEFERRED" && !deferredUntil;
  const incompleto = faltaMotivo || faltaData;

  async function submit() {
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/chamados/aprovacao", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          decision,
          reason: reason.trim() || null,
          deferredUntil: decision === "DEFERRED" ? deferredUntil : null,
        }),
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
          {done === "APPROVED"
            ? "Execução aprovada"
            : done === "REJECTED"
              ? "Solicitação recusada"
              : "Atendimento adiado"}
        </h1>
        <p className="mx-auto mt-2 max-w-sm text-sm text-navy-100/60">
          {done === "APPROVED"
            ? "Obrigado! Nossa equipe já está liberada para executar. O faturamento considera as horas efetivamente executadas."
            : done === "REJECTED"
              ? "Registramos a sua recusa e a execução não será iniciada. Se mudar de ideia, fale com a nossa equipe."
              : "Registramos o adiamento. O atendimento fica liberado a partir da data que você escolheu."}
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
        <button
          type="button"
          onClick={() => setDecision("DEFERRED")}
          className={optionCls(decision === "DEFERRED")}
          aria-pressed={decision === "DEFERRED"}
        >
          <CalendarClock className="h-4 w-4" />
          Adiar
        </button>
      </div>

      {decision === "DEFERRED" && (
        <div className="mt-4">
          <label
            htmlFor="adiar-ate"
            className="mb-1 block text-xs font-medium text-navy-100/60"
          >
            Adiar até *
          </label>
          <input
            id="adiar-ate"
            type="date"
            min={minDate}
            value={deferredUntil}
            onChange={(e) => setDeferredUntil(e.target.value)}
            className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-emerald-400/60 focus:outline-none focus:ring-1 focus:ring-emerald-400/40"
          />
          <p className="mt-1 text-xs text-navy-100/40">
            A partir desta data o atendimento fica liberado. Até lá, o chamado
            continua parado.
          </p>
        </div>
      )}

      {precisaMotivo && (
        <div className="mt-4">
          <label
            htmlFor="motivo-decisao"
            className="mb-1 block text-xs font-medium text-navy-100/60"
          >
            {decision === "REJECTED"
              ? "Motivo da recusa *"
              : "Motivo do adiamento *"}
          </label>
          <textarea
            id="motivo-decisao"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={
              decision === "REJECTED"
                ? "Ex.: o valor ficou acima do previsto para este mês."
                : "Ex.: sem orçamento agora; retomar no próximo trimestre."
            }
            className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-1 focus:ring-emerald-400/40"
          />
          <p className="mt-1 text-xs text-navy-100/40">
            Obrigatório — é o que permite à equipe saber o que fazer a seguir.
          </p>
        </div>
      )}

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
        disabled={sending || incompleto}
        className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 py-3 text-sm font-semibold text-navy-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {sending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Enviando…
          </>
        ) : (
          <>
            Confirmar{" "}
            {decision === "APPROVED"
              ? "aprovação"
              : decision === "REJECTED"
                ? "recusa"
                : "adiamento"}
          </>
        )}
      </button>
      <p className="mt-3 text-center text-[11px] text-navy-100/30">
        Esta resposta pode ser enviada uma única vez.
      </p>
    </div>
  );
}
