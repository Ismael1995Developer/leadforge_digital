"use client";

/**
 * Encerramento do chamado (2D): pedido de confirmação ao solicitante,
 * contestação, encerramento e avaliação — e a decisão do gestor. Só leitura
 * do que o backend devolve em `closureCycles`; toda regra é do servidor.
 */

import { useState } from "react";
import { CheckCircle2, Loader2, RotateCcw, Star, XCircle } from "lucide-react";
import { PRIORITY_LABELS } from "@backend/lib/tarefas/types";
import type { TicketClosureCycleDTO } from "@backend/lib/tickets/closure-repository";
import type { TicketStatus } from "@backend/lib/tickets/types";

/** Espelha `MIN_REASON_LENGTH` de `lib/tickets/approval-decision.ts`. */
const MIN_JUSTIFICATION = 5;

function fmt(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function emailSituation(
  email: TicketClosureCycleDTO["confirmationEmail"],
  deliveredAt: string | null,
): string {
  if (deliveredAt) return `E-mail entregue em ${fmt(deliveredAt)}`;
  if (!email) return "E-mail ainda não enviado (sem destinatário válido?)";
  if (email.status === "WAITING" || email.status === "PROCESSING") {
    return `E-mail na fila — envio previsto para ${fmt(email.scheduledFor)}`;
  }
  if (email.status === "SENT") return `E-mail enviado em ${fmt(email.sentAt)}`;
  if (email.status === "FAILED") return "Falha no envio do e-mail";
  return "Envio do e-mail cancelado";
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-2">
      <span className="shrink-0 text-xs text-navy-100/50 sm:w-44">{label}</span>
      <span className="text-sm text-white">{children}</span>
    </div>
  );
}

export function ClosureBlock({
  ticketId,
  status,
  cycles,
  isAdmin,
  onDecided,
}: {
  ticketId: string;
  status: TicketStatus;
  cycles: TicketClosureCycleDTO[];
  isAdmin: boolean;
  onDecided: () => void | Promise<void>;
}) {
  const [closing, setClosing] = useState(false);
  const [justification, setJustification] = useState("");
  const [sending, setSending] = useState<null | "CONFIRM_REOPEN" | "CLOSE">(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const latest = cycles.length ? cycles[cycles.length - 1] : null;
  const history = cycles.slice(0, -1).reverse();
  const pendingContest =
    latest?.status === "CONTESTED" &&
    !latest.managerDecision &&
    status !== "CLOSED" &&
    status !== "CANCELLED";
  const canClose =
    isAdmin &&
    status !== "CLOSED" &&
    status !== "CANCELLED" &&
    (latest?.status === "AWAITING_REQUESTER" ||
      pendingContest ||
      status === "RESOLVED");

  if (!latest && status !== "RESOLVED") return null;

  async function decide(decision: "CONFIRM_REOPEN" | "CLOSE") {
    setSending(decision);
    setError(null);
    try {
      const res = await fetch(`/api/painel/tickets/${ticketId}/encerramento`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          justification: justification.trim() || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || "Não foi possível registrar a decisão.");
        return;
      }
      setClosing(false);
      setJustification("");
      await onDecided();
    } catch {
      setError("Falha de conexão.");
    } finally {
      setSending(null);
    }
  }

  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
        Encerramento
      </p>

      {!latest && (
        <p className="text-sm text-navy-100/60">
          Resolvido antes do fluxo de confirmação — sem pedido ao solicitante. O
          gestor pode encerrar com justificativa.
        </p>
      )}

      {latest?.status === "AWAITING_REQUESTER" && (
        <div className="space-y-1.5">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-amber-200">
            <CheckCircle2 className="h-4 w-4" aria-hidden />
            Execução concluída
          </p>
          <Row label="Situação">Aguardando confirmação do solicitante</Row>
          <Row label="Prazo">{fmt(latest.deadlineAt)}</Row>
          <Row label="E-mail">
            {emailSituation(latest.confirmationEmail, latest.deliveredAt)}
          </Row>
        </div>
      )}

      {latest?.status === "CONTESTED" && (
        <div className="space-y-1.5">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-red-300">
            <RotateCcw className="h-4 w-4" aria-hidden />
            Contestação recebida
          </p>
          <Row label="Motivo">
            <span className="whitespace-pre-wrap">{latest.contestReason}</span>
          </Row>
          <Row label="Recebida em">{fmt(latest.respondedAt)}</Row>
          <Row label="SLA da reabertura">
            {latest.reopenSlaDueAt
              ? fmt(latest.reopenSlaDueAt)
              : "Calendário indisponível — defina o prazo manualmente"}
          </Row>
          {latest.previousPriority && (
            <Row label="Prioridade anterior">
              {PRIORITY_LABELS[latest.previousPriority]} → Urgente
            </Row>
          )}
          {latest.managerDecision === "CONFIRM_REOPEN" && (
            <Row label="Gestor">
              Reabertura confirmada por {latest.managerDecisionByName ?? "—"} em{" "}
              {fmt(latest.managerDecisionAt)}
            </Row>
          )}
        </div>
      )}

      {latest &&
        (latest.status === "ACCEPTED" ||
          latest.status === "AUTO_CLOSED" ||
          latest.status === "MANAGER_CLOSED") && (
          <div className="space-y-1.5">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-300">
              <XCircle className="h-4 w-4" aria-hidden />
              Encerrado
            </p>
            <Row label="Motivo">{latest.closureReasonLabel ?? "—"}</Row>
            <Row label="Em">{fmt(latest.closedAt)}</Row>
            {latest.contestReason && (
              <Row label="Contestação">
                <span className="whitespace-pre-wrap">
                  {latest.contestReason}
                </span>
              </Row>
            )}
            {latest.managerJustification && (
              <Row label="Justificativa do gestor">
                <span className="whitespace-pre-wrap">
                  {latest.managerJustification}
                  {latest.managerDecisionByName
                    ? ` — ${latest.managerDecisionByName}`
                    : ""}
                </span>
              </Row>
            )}
            <Row label="Avaliação">
              {latest.feedbackRating ? (
                <span className="inline-flex items-center gap-1">
                  <Star
                    className="h-3.5 w-3.5 fill-amber-400 text-amber-400"
                    aria-hidden
                  />
                  {latest.feedbackRating}/5
                  {latest.feedbackComment
                    ? ` — “${latest.feedbackComment}”`
                    : ""}
                </span>
              ) : (
                "Ainda não avaliado"
              )}
            </Row>
          </div>
        )}

      {latest?.status === "SUPERSEDED" && (
        <p className="text-sm text-navy-100/60">
          O último pedido de confirmação foi substituído — a equipe retomou o
          atendimento.
        </p>
      )}

      {history.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-navy-100/50">
            Ciclos anteriores ({history.length})
          </summary>
          <ul className="mt-2 space-y-1 text-xs text-navy-100/60">
            {history.map((c) => (
              <li key={c.id}>
                Ciclo {c.cycle} — {c.statusLabel} · pedido em{" "}
                {fmt(c.requestedAt)}
                {c.contestReason ? ` · motivo: ${c.contestReason}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}

      {isAdmin && (pendingContest || canClose) && (
        <div className="mt-4 border-t border-white/10 pt-3">
          {closing ? (
            <div className="space-y-2">
              <label
                htmlFor="justificativa-encerramento"
                className="block text-xs font-medium text-navy-100/60"
              >
                Justificativa do encerramento *
              </label>
              <textarea
                id="justificativa-encerramento"
                rows={3}
                maxLength={1000}
                value={justification}
                onChange={(e) => setJustification(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-emerald-400/60 focus:outline-none focus:ring-1 focus:ring-emerald-400/40"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => decide("CLOSE")}
                  disabled={
                    sending !== null ||
                    justification.trim().length < MIN_JUSTIFICATION
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-navy-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  {sending === "CLOSE" && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  Encerrar chamado
                </button>
                <button
                  type="button"
                  onClick={() => setClosing(false)}
                  className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-navy-100/70 hover:bg-white/5"
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {pendingContest && (
                <button
                  type="button"
                  onClick={() => decide("CONFIRM_REOPEN")}
                  disabled={sending !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/80 hover:bg-white/5 disabled:opacity-50"
                >
                  {sending === "CONFIRM_REOPEN" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3.5 w-3.5" />
                  )}
                  Confirmar reabertura
                </button>
              )}
              {canClose && (
                <button
                  type="button"
                  onClick={() => setClosing(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/80 hover:bg-white/5"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Encerrar com justificativa
                </button>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="mt-2 text-xs text-red-300">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
