"use client";

/**
 * "Enviar por e-mail" dos relatórios. Coleta só o pedido: tipo, destinatários,
 * mensagem e se anexa o PDF. Período e filtros são os da tela. O servidor
 * revalida destinatários e monta o conteúdo com o escopo da sessão.
 */

import { useState } from "react";
import { Loader2, Send } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import type { ReportKind } from "@backend/lib/relatorios/validation";
import type { ReportFiltersState } from "./ReportFiltersBar";

const MAX_RECIPIENTS = 10;
const EMAIL_RE = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;

/** "a@x.com, b@y.com; c@z.com" → lista normalizada e sem repetição. */
export function parseRecipients(raw: string): {
  valid: string[];
  invalid: string[];
} {
  const parts = raw
    .split(/[\s,;]+/)
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const unique = [...new Set(parts)];
  return {
    valid: unique.filter((p) => EMAIL_RE.test(p)),
    invalid: unique.filter((p) => !EMAIL_RE.test(p)),
  };
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function ReportEmailModal({
  initialKind,
  kinds,
  filters,
  periodText,
  onClose,
}: {
  initialKind: ReportKind;
  kinds: { id: ReportKind; label: string }[];
  filters: ReportFiltersState;
  periodText: string;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<ReportKind>(initialKind);
  const [recipients, setRecipients] = useState("");
  const [message, setMessage] = useState("");
  const [attachPdf, setAttachPdf] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<number | null>(null);

  const submit = async () => {
    setError(null);
    const { valid, invalid } = parseRecipients(recipients);
    if (invalid.length) {
      setError(`E-mail inválido: ${invalid.join(", ")}`);
      return;
    }
    if (valid.length === 0) {
      setError("Informe ao menos um destinatário.");
      return;
    }
    if (valid.length > MAX_RECIPIENTS) {
      setError(`No máximo ${MAX_RECIPIENTS} destinatários.`);
      return;
    }
    setSending(true);
    try {
      const res = await fetch("/api/painel/relatorios/enviar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tipo: kind,
          from: filters.from,
          to: filters.to,
          ...(filters.userId ? { userId: filters.userId } : {}),
          ...(filters.projectPlanId
            ? { projectPlanId: filters.projectPlanId }
            : {}),
          recipients: valid,
          ...(message.trim() ? { message: message.trim() } : {}),
          attachPdf,
        }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) throw new Error(j?.error || "Não foi possível enviar.");
      setSent(j?.sent ?? valid.length);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível enviar.");
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      title="Enviar relatório por e-mail"
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5 hover:text-white"
          >
            {sent != null ? "Fechar" : "Cancelar"}
          </button>
          {sent == null && (
            <button
              type="button"
              onClick={submit}
              disabled={sending}
              className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              {sending ? "Enviando…" : "Enviar"}
            </button>
          )}
        </div>
      }
    >
      {sent != null ? (
        <p role="status" className="text-sm text-emerald-300">
          Relatório enviado para {sent}{" "}
          {sent === 1 ? "destinatário" : "destinatários"}.
        </p>
      ) : (
        <div className="space-y-4">
          <div>
            <label className={labelCls} htmlFor="report-email-kind">
              Relatório
            </label>
            <select
              id="report-email-kind"
              className={inputCls}
              value={kind}
              onChange={(e) => setKind(e.target.value as ReportKind)}
            >
              {kinds.map((k) => (
                <option key={k.id} value={k.id} className="bg-navy-950">
                  {k.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className={labelCls}>Período e filtros</span>
            <p className="rounded-lg border border-white/5 bg-white/[0.03] px-3 py-2 text-sm text-white">
              {periodText}
            </p>
          </div>
          <div>
            <label className={labelCls} htmlFor="report-email-to">
              Destinatários
            </label>
            <textarea
              id="report-email-to"
              rows={2}
              className={inputCls}
              placeholder="nome@empresa.com, outra@empresa.com"
              value={recipients}
              onChange={(e) => setRecipients(e.target.value)}
            />
            <p className="mt-1 text-[11px] text-navy-100/40">
              Separe por vírgula. Até {MAX_RECIPIENTS} endereços.
            </p>
          </div>
          <div>
            <label className={labelCls} htmlFor="report-email-message">
              Mensagem (opcional)
            </label>
            <textarea
              id="report-email-message"
              rows={3}
              maxLength={2000}
              className={inputCls}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-navy-100/80">
            <input
              type="checkbox"
              className="h-4 w-4 accent-orange-500"
              checked={attachPdf}
              onChange={(e) => setAttachPdf(e.target.checked)}
            />
            Anexar PDF
          </label>
          {error && (
            <p role="alert" className="text-sm text-red-300">
              {error}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
