"use client";

/**
 * Comunicação manual ao solicitante (2E): escolher modelo → pré-visualizar →
 * ajustar → enviar. O texto é puro; o servidor troca as variáveis, escapa e
 * decide destinatário, remetente e horário de envio. Só admin envia.
 */

import { useCallback, useEffect, useState } from "react";
import { Eye, Loader2, Mail, Send } from "lucide-react";

interface Template {
  id: string;
  label: string;
  subject: string;
  body: string;
}

interface HistoryItem {
  id: string;
  channel: string;
  type: string;
  templateLabel: string | null;
  recipient: string;
  author: string | null;
  createdAt: string;
  scheduledFor: string;
  sentAt: string | null;
  status: string;
  statusLabel: string;
}

interface CommunicationData {
  recipient: string;
  hasDeliverableRecipient: boolean;
  templates: Template[];
  variables: Array<{ key: string; label: string }>;
  history: HistoryItem[];
  canSend: boolean;
}

interface Preview {
  subject: string;
  text: string;
  recipient: string;
}

const OUTCOME_MESSAGE: Record<string, string> = {
  SENT: "Mensagem enviada ao solicitante.",
  QUEUED:
    "Fora do horário comercial: a mensagem foi agendada para o próximo expediente.",
  FAILED: "O envio falhou; o sistema tenta de novo automaticamente.",
  SKIPPED: "A mensagem não foi enviada (já enviada ou cancelada).",
};

const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none";

export function TicketCommunicationTab({ ticketId }: { ticketId: string }) {
  const [data, setData] = useState<CommunicationData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewedFor, setPreviewedFor] = useState<string | null>(null);
  const [busy, setBusy] = useState<"preview" | "send" | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(
    null,
  );
  const [requestId, setRequestId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/painel/tickets/${ticketId}/comunicacao`);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      setError(j?.error || "Não foi possível carregar a comunicação.");
      return;
    }
    setData(j as CommunicationData);
  }, [ticketId]);

  useEffect(() => {
    load().catch(() => setError("Falha de conexão."));
  }, [load]);

  const fingerprint = `${templateId}\u0000${subject}\u0000${body}`;
  const previewIsCurrent = preview !== null && previewedFor === fingerprint;

  function pickTemplate(id: string) {
    const t = data?.templates.find((x) => x.id === id);
    setTemplateId(id);
    setSubject(t?.subject ?? "");
    setBody(t?.body ?? "");
    setPreview(null);
    setFormError(null);
    setNotice(null);
    setRequestId(null);
  }

  async function post(action: "preview" | "send") {
    setBusy(action);
    setFormError(null);
    setNotice(null);
    try {
      const id = action === "send" ? (requestId ?? crypto.randomUUID()) : null;
      if (id) setRequestId(id);
      const r = await fetch(`/api/painel/tickets/${ticketId}/comunicacao`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          templateId,
          subject,
          body,
          ...(id ? { requestId: id } : {}),
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setFormError(j?.error || "Não foi possível concluir.");
        return;
      }
      if (action === "preview") {
        setPreview(j.preview as Preview);
        setPreviewedFor(fingerprint);
        return;
      }
      setNotice({
        text: OUTCOME_MESSAGE[j.outcome] ?? "Pedido registrado.",
        ok: j.outcome === "SENT" || j.outcome === "QUEUED",
      });
      setTemplateId("");
      setSubject("");
      setBody("");
      setPreview(null);
      setRequestId(null);
      await load();
    } catch {
      setFormError("Falha de conexão.");
    } finally {
      setBusy(null);
    }
  }

  if (error) {
    return (
      <p role="alert" className="text-sm text-red-300">
        {error}
      </p>
    );
  }
  if (!data) {
    return (
      <p className="flex items-center gap-2 text-sm text-navy-100/60">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Carregando…
      </p>
    );
  }

  return (
    <div className="space-y-6">
      {data.canSend && (
        <section
          aria-labelledby="comm-new"
          className="space-y-3 rounded-xl border border-white/10 p-4"
        >
          <h3 id="comm-new" className="text-sm font-semibold text-white">
            Nova mensagem ao solicitante
          </h3>
          {!data.hasDeliverableRecipient ? (
            <p className="text-sm text-amber-200">
              O solicitante não tem um e-mail válido cadastrado — não é possível
              enviar.
            </p>
          ) : (
            <>
              <p className="text-xs text-navy-100/50">
                Para: solicitante ({data.recipient}). Sem cópia; o envio
                respeita o horário comercial.
              </p>
              <label className="block space-y-1 text-xs text-navy-100/70">
                <span>Modelo</span>
                <select
                  className={inputCls}
                  value={templateId}
                  onChange={(e) => pickTemplate(e.target.value)}
                >
                  <option value="">Escolha um modelo…</option>
                  {data.templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              {templateId && (
                <>
                  <label className="block space-y-1 text-xs text-navy-100/70">
                    <span>Assunto</span>
                    <input
                      className={inputCls}
                      value={subject}
                      maxLength={160}
                      onChange={(e) => {
                        setSubject(e.target.value);
                        setRequestId(null);
                      }}
                    />
                  </label>
                  <label className="block space-y-1 text-xs text-navy-100/70">
                    <span>Mensagem</span>
                    <textarea
                      className={`${inputCls} min-h-[180px] font-mono text-xs`}
                      value={body}
                      maxLength={5000}
                      onChange={(e) => {
                        setBody(e.target.value);
                        setRequestId(null);
                      }}
                    />
                  </label>
                  <details className="text-xs text-navy-100/50">
                    <summary className="cursor-pointer">
                      Variáveis disponíveis
                    </summary>
                    <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                      {data.variables.map((v) => (
                        <li key={v.key}>
                          <code className="text-emerald-200">{`{{${v.key}}}`}</code>{" "}
                          — {v.label}
                        </li>
                      ))}
                    </ul>
                  </details>
                  {formError && (
                    <p role="alert" className="text-sm text-red-300">
                      {formError}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => post("preview")}
                      disabled={busy !== null}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/80 hover:bg-white/5 disabled:opacity-50"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden /> Pré-visualizar
                    </button>
                    <button
                      type="button"
                      onClick={() => post("send")}
                      disabled={busy !== null || !previewIsCurrent}
                      title={
                        previewIsCurrent
                          ? undefined
                          : "Pré-visualize o texto atual antes de enviar"
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                      {busy === "send" ? (
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden
                        />
                      ) : (
                        <Send className="h-3.5 w-3.5" aria-hidden />
                      )}
                      Enviar ao solicitante
                    </button>
                  </div>
                  {preview && (
                    <div
                      aria-label="Pré-visualização"
                      className={`rounded-lg border p-3 text-sm ${previewIsCurrent ? "border-emerald-400/30" : "border-amber-400/40"}`}
                    >
                      {!previewIsCurrent && (
                        <p className="mb-2 text-xs text-amber-200">
                          O texto mudou desde a pré-visualização — pré-visualize
                          de novo para enviar.
                        </p>
                      )}
                      <p className="text-xs text-navy-100/50">Assunto</p>
                      <p className="mb-2 font-medium text-white">
                        {preview.subject}
                      </p>
                      <p className="whitespace-pre-wrap break-words text-navy-100/80">
                        {preview.text}
                      </p>
                    </div>
                  )}
                </>
              )}
            </>
          )}
          {notice && (
            <p
              role="status"
              className={`text-sm ${notice.ok ? "text-emerald-200" : "text-amber-200"}`}
            >
              {notice.text}
            </p>
          )}
        </section>
      )}

      <section aria-labelledby="comm-history" className="space-y-2">
        <h3
          id="comm-history"
          className="flex items-center gap-2 text-sm font-semibold text-white"
        >
          <Mail className="h-4 w-4" aria-hidden /> Mensagens enviadas
        </h3>
        {data.history.length === 0 ? (
          <p className="text-sm text-navy-100/50">
            Nenhuma mensagem manual enviada neste chamado.
          </p>
        ) : (
          <ul className="divide-y divide-white/5">
            {data.history.map((h) => (
              <li key={h.id} className="py-2 text-sm">
                <p className="text-white">
                  {h.templateLabel ?? "Modelo não registrado"}
                </p>
                <p className="text-xs text-navy-100/50">
                  {h.channel} · {h.type} · para {h.recipient} ·{" "}
                  {fmtDateTime(h.createdAt)}
                  {h.author ? ` · por ${h.author}` : ""}
                </p>
                <p className="text-xs text-navy-100/70">
                  {h.statusLabel}
                  {h.sentAt
                    ? ` em ${fmtDateTime(h.sentAt)}`
                    : h.status === "WAITING"
                      ? ` (previsto para ${fmtDateTime(h.scheduledFor)})`
                      : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
