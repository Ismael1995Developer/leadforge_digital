"use client";

/**
 * Resposta do solicitante ao pedido de confirmação da conclusão (2D). O
 * clique aqui é o gesto deliberado — o link do e-mail só abre a página (ver
 * `api/chamados/encerramento/route.ts` sobre prefetch de scanners).
 */

import { useState } from "react";
import { Check, Loader2, RotateCcw, ThumbsUp } from "lucide-react";

type Action = "ACCEPT" | "CONTEST";

/** Espelha `MIN_REASON_LENGTH` de `lib/tickets/approval-decision.ts`. */
const MIN_REASON = 5;

export function EncerramentoForm({
  token,
  preselect,
}: {
  token: string;
  preselect: Action;
}) {
  const [action, setAction] = useState<Action>(preselect);
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);

  const faltaMotivo = action === "CONTEST" && reason.trim().length < MIN_REASON;

  async function submit() {
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/chamados/encerramento", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          action,
          reason: action === "CONTEST" ? reason.trim() : null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || "Não foi possível registrar a sua resposta.");
        return;
      }
      setDone(action);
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
        <h2 className="text-xl font-bold text-white">
          {done === "ACCEPT" ? "Conclusão confirmada" : "Correção solicitada"}
        </h2>
        <p className="mx-auto mt-2 max-w-sm text-sm text-navy-100/60">
          {done === "ACCEPT"
            ? "Obrigado! O chamado foi encerrado."
            : "Registramos o seu pedido. O chamado foi reaberto e a equipe vai retomar o atendimento com prioridade."}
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
      <div className="flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          onClick={() => setAction("ACCEPT")}
          className={optionCls(action === "ACCEPT")}
          aria-pressed={action === "ACCEPT"}
        >
          <ThumbsUp className="h-4 w-4" />
          Confirmar conclusão
        </button>
        <button
          type="button"
          onClick={() => setAction("CONTEST")}
          className={optionCls(action === "CONTEST")}
          aria-pressed={action === "CONTEST"}
        >
          <RotateCcw className="h-4 w-4" />
          Solicitar correção
        </button>
      </div>

      {action === "CONTEST" && (
        <div className="mt-4">
          <label
            htmlFor="motivo-correcao"
            className="mb-1 block text-xs font-medium text-navy-100/60"
          >
            O que precisa ser corrigido? *
          </label>
          <textarea
            id="motivo-correcao"
            rows={4}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Descreva o que não ficou como esperado."
            className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-1 focus:ring-emerald-400/40"
          />
          <p className="mt-1 text-xs text-navy-100/40">
            Obrigatório — o chamado volta para a equipe com este motivo.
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
        disabled={sending || faltaMotivo}
        className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 py-3 text-sm font-semibold text-navy-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {sending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Enviando…
          </>
        ) : action === "ACCEPT" ? (
          "Confirmar conclusão"
        ) : (
          "Enviar pedido de correção"
        )}
      </button>
      <p className="mt-3 text-center text-[11px] text-navy-100/30">
        Esta resposta pode ser enviada uma única vez.
      </p>
    </div>
  );
}
