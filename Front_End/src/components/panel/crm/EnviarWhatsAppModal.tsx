"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Loader2,
  MessageCircle,
  Send,
  ExternalLink,
} from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import {
  checkNumber,
  fetchStatus,
  sendMessage,
} from "@backend/lib/whatsapp/client";
import { toWhatsAppNumber } from "@backend/lib/whatsapp/phone";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import type { DealDTO } from "@backend/lib/crm/types";
import type { CrmContactDTO } from "@backend/lib/crm/contacts/types";
import type { TemplateDTO } from "@backend/lib/templates/types";
import {
  todayLabel,
  nowLabel,
  type TemplateVariables,
} from "@backend/lib/templates/variables";
import { resolveMessageTemplateBody } from "@backend/lib/templates/legacyCompat";
import type { TemplateVariableContext } from "@backend/lib/templates/registry";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-1 focus:ring-emerald-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

interface RecipientOption {
  id: string;
  name: string;
  whatsapp: string;
}

export function EnviarWhatsAppModal({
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
  const [connected, setConnected] = useState<boolean | null>(null);
  const [recipients, setRecipients] = useState<RecipientOption[]>([]);
  const [recipientId, setRecipientId] = useState("");
  const [manualNumber, setManualNumber] = useState("");
  const [templates, setTemplates] = useState<TemplateDTO[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [text, setText] = useState("");
  const [saveAsTemplate, setSaveAsTemplate] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentJid, setSentJid] = useState<string | null>(null);
  const [proposalLink, setProposalLink] = useState<string | undefined>();

  useEffect(() => {
    let active = true;
    async function load() {
      const [dealRes, statusRes, contactsRes, proposalsRes, templatesRes] =
        await Promise.all([
          fetch(`/api/painel/crm/${dealId}`).then((r) =>
            r.ok ? r.json() : null,
          ),
          fetchStatus(spaceId).catch(() => null),
          fetch("/api/painel/crm/contatos").then((r) =>
            r.ok ? r.json() : null,
          ),
          fetch(`/api/painel/propostas?dealId=${dealId}&pageSize=100`).then(
            (r) => (r.ok ? r.json() : null),
          ),
          fetch("/api/painel/templates?channel=WhatsApp&sort=usage").then(
            (r) => (r.ok ? r.json() : null),
          ),
        ]);
      if (!active) return;

      const d: DealDTO | null = dealRes?.deal ?? null;
      setDeal(d);
      setConnected(statusRes?.status === "connected");

      const allContacts: CrmContactDTO[] = contactsRes?.contacts ?? [];
      const forThisDeal = allContacts.filter(
        (c) =>
          c.id === d?.contactId || (d?.clientId && c.clientId === d.clientId),
      );
      const opts: RecipientOption[] = forThisDeal
        .filter((c) => c.whatsapp)
        .map((c) => ({ id: c.id, name: c.name, whatsapp: c.whatsapp! }));

      if (d?.clientId) {
        const clientRes = await fetch(
          `/api/painel/clientes/${d.clientId}`,
        ).then((r) => (r.ok ? r.json() : null));
        const clientWhatsapp = clientRes?.client?.whatsapp;
        if (
          clientWhatsapp &&
          !opts.some((o) => o.whatsapp === clientWhatsapp)
        ) {
          opts.push({
            id: "client",
            name: d.clientName ? `${d.clientName} (empresa)` : "Empresa",
            whatsapp: clientWhatsapp,
          });
        }
      }
      if (!active) return;
      setRecipients(opts);
      setRecipientId(
        (d?.contactId && opts.find((o) => o.id === d.contactId)?.id) ||
          opts[0]?.id ||
          "",
      );

      const firstProposal = proposalsRes?.proposals?.[0];
      if (firstProposal?.shareToken) {
        setProposalLink(
          `${window.location.origin}/proposta/${firstProposal.shareToken}`,
        );
      }

      setTemplates(templatesRes?.templates ?? []);
      setLoading(false);
    }
    load();
    return () => {
      active = false;
    };
  }, [dealId, spaceId]);

  const selectedRecipient = recipients.find((r) => r.id === recipientId);

  // Mecanismo legado (chave plana, `{{nome}}`) — intocado, mesmos campos de
  // sempre. Templates antigos continuam resolvendo exatamente como hoje.
  const variables: TemplateVariables = useMemo(
    () => ({
      nome: selectedRecipient?.name ?? deal?.contactName ?? undefined,
      empresa: deal?.clientName ?? undefined,
      servico: deal?.interest ?? undefined,
      responsavel: deal?.assigneeName ?? undefined,
      data: todayLabel(),
      horario: nowLabel(),
      link_proposta: proposalLink,
    }),
    [selectedRecipient, deal, proposalLink],
  );

  // Mecanismo moderno (`{{categoria.campo}}`) — mesmos dados já carregados
  // acima, só reorganizados no formato do registry (§4/§6: nenhum dado novo
  // buscado, nenhuma chamada extra). Alimenta templates criados/editados
  // pelo novo seletor de variáveis.
  const modernContext: TemplateVariableContext = useMemo(
    () => ({
      client: {
        companyName: deal?.clientName,
        contactName: selectedRecipient?.name ?? deal?.contactName,
      },
      deal: {
        title: deal?.title,
        interest: deal?.interest,
        assigneeName: deal?.assigneeName,
      },
      proposal: { link: proposalLink },
      space: { name: getSpace(spaceId).name },
    }),
    [selectedRecipient, deal, proposalLink, spaceId],
  );

  const applyTemplate = (id: string) => {
    setTemplateId(id);
    const t = templates.find((x) => x.id === id);
    if (t) {
      setText(resolveMessageTemplateBody(t.body, variables, modernContext));
    }
  };

  async function handleSend() {
    setSending(true);
    setError(null);
    try {
      const rawNumber = selectedRecipient?.whatsapp || manualNumber;
      const normalized = rawNumber ? toWhatsAppNumber(rawNumber) : null;
      if (!normalized) {
        throw new Error("Informe um número de WhatsApp válido.");
      }
      if (!text.trim()) {
        throw new Error("Escreva a mensagem antes de enviar.");
      }
      const check = await checkNumber(spaceId, normalized);
      if (!check.exists || !check.jid) {
        throw new Error("Este número não foi encontrado no WhatsApp.");
      }
      await sendMessage(spaceId, check.jid, text.trim());
      await fetch(`/api/painel/crm/${dealId}/whatsapp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jid: check.jid,
          text: text.trim(),
          contactName: selectedRecipient?.name,
          templateId: templateId || undefined,
        }),
      }).catch(() => undefined);
      if (saveAsTemplate) {
        await fetch("/api/painel/templates", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            category: "Outro",
            title: deal ? `Mensagem — ${deal.title}` : "Nova mensagem rápida",
            body: text.trim(),
            channel: "WhatsApp",
          }),
        }).catch(() => undefined);
      }
      setSentJid(check.jid);
      onSent?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao enviar mensagem.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm sm:p-8"
      onClick={onClose}
    >
      <div
        className="my-auto w-full max-w-lg rounded-2xl border border-white/10 bg-navy-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-white/10 px-6 py-4">
          <FaWhatsapp className="h-5 w-5 text-emerald-400" />
          <h2 className="text-lg font-bold text-white">Enviar WhatsApp</h2>
        </div>

        <div className="max-h-[75vh] overflow-y-auto p-6">
          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-navy-100/30" />
            </div>
          ) : connected === false ? (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
              <p className="mb-2 flex items-center gap-2 font-medium">
                <AlertTriangle className="h-4 w-4" />
                WhatsApp desconectado.
              </p>
              <p className="text-amber-100/70">
                Acesse o módulo de atendimento para reconectar.
              </p>
              <a
                href="/dashboard/atendimento"
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 px-3 py-1.5 text-xs font-semibold hover:bg-amber-500/10"
              >
                Ir para o Atendimento
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          ) : sentJid ? (
            <div className="space-y-3 text-center">
              <p className="text-sm text-emerald-300">
                Mensagem enviada com sucesso!
              </p>
              <a
                href={`/dashboard/atendimento?jid=${encodeURIComponent(sentJid)}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-4 py-2 text-sm font-medium text-navy-100/80 hover:bg-white/5 hover:text-white"
              >
                <MessageCircle className="h-4 w-4" />
                Abrir conversa no atendimento
              </a>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <label className={labelCls} htmlFor="recipient">
                  Destinatário
                </label>
                {recipients.length > 0 ? (
                  <select
                    id="recipient"
                    className={inputCls}
                    value={recipientId}
                    onChange={(e) => setRecipientId(e.target.value)}
                  >
                    {recipients.map((r) => (
                      <option key={r.id} value={r.id} className="bg-navy-950">
                        {r.name} — {r.whatsapp}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className={inputCls}
                    placeholder="(11) 98888-7777"
                    value={manualNumber}
                    onChange={(e) => setManualNumber(e.target.value)}
                  />
                )}
              </div>

              {templates.length > 0 && (
                <div>
                  <label className={labelCls} htmlFor="template">
                    Mensagem rápida
                  </label>
                  <select
                    id="template"
                    className={inputCls}
                    value={templateId}
                    onChange={(e) => applyTemplate(e.target.value)}
                  >
                    <option value="" className="bg-navy-950">
                      Escrever manualmente
                    </option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id} className="bg-navy-950">
                        {t.favorite ? "★ " : ""}
                        {t.title} ({t.category})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className={labelCls} htmlFor="text">
                  Mensagem
                </label>
                <textarea
                  id="text"
                  rows={6}
                  className={`${inputCls} resize-none`}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Escreva a mensagem..."
                />
              </div>

              {text.trim() && (
                <div>
                  <p className={labelCls}>Prévia</p>
                  <div className="rounded-lg rounded-tl-none bg-emerald-900/30 px-3 py-2 text-sm text-emerald-50">
                    <p className="whitespace-pre-wrap">{text}</p>
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-navy-100/60">
                <input
                  type="checkbox"
                  checked={saveAsTemplate}
                  onChange={(e) => setSaveAsTemplate(e.target.checked)}
                  className="rounded border-white/20 bg-navy-950"
                />
                Salvar como nova mensagem rápida
              </label>

              {error && (
                <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
                  {error}
                </p>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={sending || !text.trim()}
                  onClick={handleSend}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
                >
                  {sending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  {sending ? "Enviando..." : "Confirmar envio"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
