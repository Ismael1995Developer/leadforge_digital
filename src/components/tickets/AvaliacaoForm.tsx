"use client";

/**
 * Avaliação do atendimento (2D): nota 1–5 e comentário opcional. A nota do
 * link do e-mail só pré-seleciona — gravar exige o clique (prefetch de
 * scanners nunca registra avaliação).
 */

import { useState } from "react";
import { Check, Loader2, Star } from "lucide-react";

const MAX_COMMENT = 1000;

export function AvaliacaoForm({
  token,
  preselect,
}: {
  token: string;
  preselect: number | null;
}) {
  const [rating, setRating] = useState<number | null>(preselect);
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!rating) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/chamados/avaliacao", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          rating,
          comment: comment.trim() || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || "Não foi possível registrar a sua avaliação.");
        return;
      }
      setDone(true);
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
          Obrigado pela avaliação!
        </h2>
        <p className="mx-auto mt-2 max-w-sm text-sm text-navy-100/60">
          A sua opinião ajuda a melhorar o nosso atendimento.
        </p>
      </div>
    );
  }

  return (
    <div>
      <div
        className="flex justify-center gap-2"
        role="radiogroup"
        aria-label="Nota do atendimento"
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={rating === n}
            aria-label={`Nota ${n}`}
            onClick={() => setRating(n)}
            className="rounded-lg p-1 transition-transform hover:scale-110"
          >
            <Star
              className={`h-9 w-9 ${
                rating !== null && n <= rating
                  ? "fill-amber-400 text-amber-400"
                  : "text-navy-100/30"
              }`}
            />
          </button>
        ))}
      </div>

      <div className="mt-5">
        <label
          htmlFor="comentario-avaliacao"
          className="mb-1 block text-xs font-medium text-navy-100/60"
        >
          Comentário (opcional)
        </label>
        <textarea
          id="comentario-avaliacao"
          rows={3}
          maxLength={MAX_COMMENT}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-1 focus:ring-emerald-400/40"
        />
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
        disabled={sending || !rating}
        className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 py-3 text-sm font-semibold text-navy-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {sending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Enviando…
          </>
        ) : (
          "Enviar avaliação"
        )}
      </button>
      <p className="mt-3 text-center text-[11px] text-navy-100/30">
        A avaliação pode ser enviada uma única vez.
      </p>
    </div>
  );
}
