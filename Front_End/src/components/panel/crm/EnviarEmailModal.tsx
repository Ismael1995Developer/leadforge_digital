"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, Loader2, Mail, Send } from "lucide-react";
import type { DealDTO } from "@backend/lib/crm/types";
import type { CrmContactDTO } from "@backend/lib/crm/contacts/types";
import type { TemplateDTO } from "@backend/lib/templates/types";
import type { SpaceId } from "@backend/lib/spaces/config";
import { getSpace } from "@backend/lib/spaces/config";
import {
  nowLabel,
  todayLabel,
  type TemplateVariables,
} from "@backend/lib/templates/variables";
import { resolveMessageTemplateBody } from "@backend/lib/templates/legacyCompat";
import type { TemplateVariableContext } from "@backend/lib/templates/registry";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-cyan-400/60 focus:outline-none focus:ring-1 focus:ring-cyan-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function EnviarEmailModal({
  dealId,
  spaceId,
  onClose,
  onSent,
}: {
  dealId: string;
  spaceId: SpaceId;
  onClose: () => void;
  onSent?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [deal, setDeal] = useState<DealDTO | null>(null);
  const [templates, setTemplates] = useState<TemplateDTO[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [recipient, setRecipient] = useState("");
  const [recipientSuggestions, setRecipientSuggestions] = useState<string[]>(
    [],
  );
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [proposalLink, setProposalLink] = useState<string | undefined>();
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyPreview, setCopyPreview] = useState<{
    cc: string[];
    senderProfileLabel: string | null;
  } | null>(null);
  const [copyPreviewLoading, setCopyPreviewLoading] = useState(false);
  const idempotencyKey = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      const [dealRes, contactsRes, proposalsRes, templatesRes] =
        await Promise.all([
          fetch(`/api/painel/crm/${dealId}`).then((r) =>
            r.ok ? r.json() : null,
          ),
          fetch("/api/painel/crm/contatos").then((r) =>
            r.ok ? r.json() : null,
          ),
          fetch(`/api/painel/propostas?dealId=${dealId}&pageSize=100`).then(
            (r) => (r.ok ? r.json() : null),
          ),
          fetch("/api/painel/templates?channel=E-mail&sort=usage").then((r) =>
            r.ok ? r.json() : null,
          ),
        ]);
      if (!active) return;
      const d: DealDTO | null = dealRes?.deal ?? null;
      setDeal(d);
      const contacts: CrmContactDTO[] = contactsRes?.contacts ?? [];
      const emails = contacts
        .filter(
          (contact) =>
            contact.email &&
            (contact.id === d?.contactId ||
              (d?.clientId && contact.clientId === d.clientId)),
        )
        .map((contact) => contact.email!)
        .filter((email, index, all) => all.indexOf(email) === index);

      if (d?.clientId) {
        const clientRes = await fetch(
          `/api/painel/clientes/${d.clientId}`,
        ).then((r) => (r.ok ? r.json() : null));
        const clientEmail = clientRes?.client?.email as string | undefined;
        if (clientEmail && !emails.includes(clientEmail))
          emails.push(clientEmail);
      }
      if (!active) return;
      setRecipientSuggestions(emails);
      setRecipient(emails[0] ?? "");
      const firstProposal = proposalsRes?.proposals?.[0];
      if (firstProposal?.shareToken) {
        setProposalLink(
          `${window.location.origin}/proposta/${firstProposal.shareToken}`,
        );
      }
      setTemplates(templatesRes?.templates ?? []);
      setLoading(false);
    }
    void load();
    return () => {
      active = false;
    };
  }, [dealId]);

  const variables: TemplateVariables = useMemo(
    () => ({
      nome: deal?.contactName ?? undefined,
      empresa: deal?.clientName ?? undefined,
      servico: deal?.interest ?? undefined,
      responsavel: deal?.assigneeName ?? undefined,
      data: todayLabel(),
      horario: nowLabel(),
      link_proposta: proposalLink,
    }),
    [deal, proposalLink],
  );
  const context: TemplateVariableContext = useMemo(
    () => ({
      client: {
        companyName: deal?.clientName,
        contactName: deal?.contactName,
        email: recipient,
      },
      deal: {
        title: deal?.title,
        interest: deal?.interest,
        assigneeName: deal?.assigneeName,
      },
      proposal: { link: proposalLink },
      space: { name: getSpace(spaceId).name },
    }),
    [deal, proposalLink, recipient, spaceId],
  );

  function applyTemplate(id: string) {
    setTemplateId(id);
    const template = templates.find((item) => item.id === id);
    if (!template) return;
    setSubject(template.title);
    setBody(resolveMessageTemplateBody(template.body, variables, context));
  }

  async function openConfirm() {
    setError(null);
    setCopyPreview(null);
    setCopyPreviewLoading(true);
    setConfirming(true);
    try {
      const res = await fetch(
        `/api/painel/crm/${dealId}/email?recipient=${encodeURIComponent(recipient.trim())}`,
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          json.error || "Não foi possível pré-visualizar cópias.",
        );
      }
      setCopyPreview({
        cc: Array.isArray(json.cc) ? json.cc : [],
        senderProfileLabel:
          typeof json.senderProfileLabel === "string"
            ? json.senderProfileLabel
            : null,
      });
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível pré-visualizar cópias.",
      );
      setConfirming(false);
    } finally {
      setCopyPreviewLoading(false);
    }
  }

  async function handleSend() {
    setSending(true);
    setError(null);
    try {
      idempotencyKey.current ??= window.crypto.randomUUID();
      const res = await fetch(`/api/painel/crm/${dealId}/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipient,
          subject,
          body,
          templateId: templateId || undefined,
          idempotencyKey: idempotencyKey.current,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Não foi possível enviar.");
      setSent(true);
      onSent?.();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Não foi possível enviar.",
      );
      setConfirming(false);
    } finally {
      setSending(false);
    }
  }

  const ready = recipient.trim() && subject.trim() && body.trim();

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm sm:p-8"
      onClick={onClose}
    >
      <div
        className="my-auto w-full max-w-2xl rounded-2xl border border-white/10 bg-navy-900 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-white/10 px-6 py-4">
          <Mail className="h-5 w-5 text-cyan-300" />
          <h2 className="text-lg font-bold text-white">
            Enviar e-mail comercial
          </h2>
        </div>
        <div className="max-h-[78vh] overflow-y-auto p-6">
          {loading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-5 w-5 animate-spin text-navy-100/40" />
            </div>
          ) : sent ? (
            <div className="space-y-4 py-6 text-center">
              <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-400" />
              <p className="text-sm font-medium text-emerald-200">
                E-mail enviado e registrado no histórico do negócio.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-white/10 px-4 py-2 text-sm text-white hover:bg-white/5"
              >
                Fechar
              </button>
            </div>
          ) : confirming ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
                Confirme o envio. Esta ação usa o SMTP configurado e será
                registrada na timeline.
              </div>
              <div className="rounded-lg border border-white/10 bg-navy-950/50 p-4 text-sm">
                <p className="text-xs text-navy-100/40">Destinatário</p>
                <p className="text-white">{recipient}</p>
                {copyPreviewLoading ? (
                  <p className="mt-3 flex items-center gap-2 text-xs text-navy-100/40">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Carregando cópias…
                  </p>
                ) : (
                  <>
                    {copyPreview?.senderProfileLabel && (
                      <>
                        <p className="mt-3 text-xs text-navy-100/40">
                          Remetente previsto
                        </p>
                        <p className="text-white">
                          {copyPreview.senderProfileLabel}
                        </p>
                      </>
                    )}
                    <p className="mt-3 text-xs text-navy-100/40">Em cópia</p>
                    {copyPreview && copyPreview.cc.length > 0 ? (
                      <ul className="mt-1 list-inside list-disc text-navy-100/80">
                        {copyPreview.cc.map((email) => (
                          <li key={email}>{email}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-navy-100/50">Nenhuma</p>
                    )}
                  </>
                )}
                <p className="mt-3 text-xs text-navy-100/40">Assunto</p>
                <p className="text-white">{subject}</p>
                <p className="mt-3 text-xs text-navy-100/40">Mensagem</p>
                <p className="mt-1 whitespace-pre-wrap text-navy-100/80">
                  {body}
                </p>
              </div>
              {error && <p className="text-sm text-red-400">{error}</p>}
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => setConfirming(false)}
                  className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm text-navy-100/60 hover:text-white"
                >
                  <ArrowLeft className="h-4 w-4" /> Editar
                </button>
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => void handleSend()}
                  className="inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {sending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  {sending ? "Enviando…" : "Confirmar envio"}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <label className={labelCls} htmlFor="email-recipient">
                  Destinatário
                </label>
                <input
                  id="email-recipient"
                  type="email"
                  list="deal-email-suggestions"
                  className={inputCls}
                  value={recipient}
                  onChange={(event) => setRecipient(event.target.value)}
                  placeholder="contato@empresa.com"
                />
                <datalist id="deal-email-suggestions">
                  {recipientSuggestions.map((email) => (
                    <option key={email} value={email} />
                  ))}
                </datalist>
              </div>
              {templates.length > 0 && (
                <div>
                  <label className={labelCls} htmlFor="email-template">
                    Template de e-mail
                  </label>
                  <select
                    id="email-template"
                    className={inputCls}
                    value={templateId}
                    onChange={(event) => applyTemplate(event.target.value)}
                  >
                    <option value="" className="bg-navy-950">
                      Escrever manualmente
                    </option>
                    {templates.map((template) => (
                      <option
                        key={template.id}
                        value={template.id}
                        className="bg-navy-950"
                      >
                        {template.favorite ? "★ " : ""}
                        {template.title} ({template.category})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className={labelCls} htmlFor="email-subject">
                  Assunto
                </label>
                <input
                  id="email-subject"
                  className={inputCls}
                  value={subject}
                  onChange={(event) => setSubject(event.target.value)}
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="email-body">
                  Mensagem
                </label>
                <textarea
                  id="email-body"
                  rows={10}
                  className={`${inputCls} resize-y`}
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                />
              </div>
              <p className="text-[11px] text-navy-100/40">
                O cabeçalho usa a marca do Space e, quando houver, o logo
                parceiro do cliente.
              </p>
              {error && (
                <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
                  {error}
                </p>
              )}
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg px-4 py-2 text-sm text-navy-100/60 hover:text-white"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={!ready}
                  onClick={() => void openConfirm()}
                  className="rounded-lg bg-cyan-600 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  Revisar envio
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
