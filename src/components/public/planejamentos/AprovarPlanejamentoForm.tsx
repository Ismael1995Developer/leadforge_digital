"use client";

import { useState } from "react";

/** Aprovar / solicitar ajustes — token vem da página, nunca de log. */
export function AprovarPlanejamentoForm({ token }: { token: string }) {
  const [comment, setComment] = useState("");
  const [status, setStatus] = useState<"idle" | "ok" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function respond(decision: "APPROVE" | "REQUEST_CHANGES") {
    if (!token || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/aprovar-planejamento", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token,
          decision,
          ...(decision === "REQUEST_CHANGES"
            ? { comment: comment.trim() }
            : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus("error");
        setMessage(json?.error || "Não foi possível registrar a resposta.");
        return;
      }
      setStatus("ok");
      setMessage(
        decision === "APPROVE"
          ? "Planejamento aprovado. A equipe poderá iniciar o desenvolvimento."
          : "Solicitação de ajustes registrada. A equipe vai revisar.",
      );
    } catch {
      setStatus("error");
      setMessage("Falha de conexão.");
    } finally {
      setBusy(false);
    }
  }

  if (status === "ok") {
    return (
      <p className="mt-8 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
        {message}
      </p>
    );
  }

  return (
    <div className="mt-8 space-y-4">
      <label className="block text-sm font-medium">
        Comentário (obrigatório para solicitar ajustes)
        <textarea
          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
          rows={4}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={4000}
        />
      </label>
      {status === "error" && message && (
        <p className="text-sm text-red-600">{message}</p>
      )}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => respond("APPROVE")}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          Aprovar planejamento
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => respond("REQUEST_CHANGES")}
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50"
        >
          Solicitar ajustes
        </button>
      </div>
    </div>
  );
}
