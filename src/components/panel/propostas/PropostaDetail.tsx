"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Link2,
  MessageCircle,
  Pencil,
  Printer,
  Target,
  Trash2,
} from "lucide-react";
import {
  PROPOSAL_STATUSES,
  PROPOSAL_STATUS_LABELS,
  type ProposalDTO,
} from "@/lib/propostas/types";
import type { CompanyInfoDTO } from "@/lib/empresa/types";
import { Modal } from "@/components/panel/Modal";
import { PropostaForm } from "./PropostaForm";
import { ProposalPreview, type StrategicClient } from "./ProposalPreview";

export function PropostaDetail({
  proposal,
  text,
  company,
  strategicClients,
}: {
  proposal: ProposalDTO;
  text: string;
  company: CompanyInfoDTO;
  strategicClients?: StrategicClient[];
}) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [publicUrl, setPublicUrl] = useState("");
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (proposal.shareToken) {
      setPublicUrl(`${window.location.origin}/proposta/${proposal.shareToken}`);
    }
  }, [proposal.shareToken]);

  const whatsappUrl = () => {
    const message = [
      proposal.clientName ? `Olá, ${proposal.clientName}!` : "Olá!",
      `Sua proposta digital \"${proposal.title}\" está disponível aqui: ${publicUrl}`,
    ].join("\n\n");
    const digits = (proposal.clientWhatsapp ?? "").replace(/\D/g, "");
    const number =
      digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
    const base = number
      ? `https://wa.me/${number}`
      : "https://api.whatsapp.com/send";
    return `${base}?text=${encodeURIComponent(message)}`;
  };

  const copy = async () => {
    try {
      const message = publicUrl
        ? `${text}\n\nAcesse a proposta digital: ${publicUrl}`
        : text;
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      if (publicUrl) markSentIfDraft();
    } catch {
      // Clipboard may be blocked by the browser context.
    }
  };

  const openWhatsApp = () => {
    if (!publicUrl) return;
    window.open(whatsappUrl(), "_blank", "noopener,noreferrer");
    markSentIfDraft();
  };

  const changeStatus = async (status: string) => {
    setBusy(true);
    try {
      await fetch(`/api/painel/propostas/${proposal.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  // Toda proposta nasce "Rascunho" — o botão de aceitar/recusar na página
  // pública só aparece com status "Enviada" (ver ProposalResponse.tsx). Sem
  // isto, compartilhar o link de uma proposta ainda em rascunho mostra tudo
  // pro cliente, mas sem nenhum jeito de responder. Marca como enviada no
  // primeiro compartilhamento de verdade (copiar ou WhatsApp) — silencioso,
  // não bloqueia a ação principal se falhar.
  const markSentIfDraft = () => {
    if (proposal.status !== "DRAFT") return;
    fetch(`/api/painel/propostas/${proposal.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "SENT" }),
    })
      .then(() => router.refresh())
      .catch(() => {});
  };

  const registerCrm = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/painel/propostas/${proposal.id}/crm`, {
        method: "POST",
      });
      if (res.ok) router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/painel/propostas/${proposal.id}`, {
        method: "DELETE",
      });
      if (res.ok) router.push("/dashboard/propostas");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="print-hide mx-auto mb-5 flex max-w-[1120px] flex-wrap items-center justify-between gap-3">
        <Link
          href="/dashboard/propostas"
          className="inline-flex items-center gap-2 text-sm text-navy-100/60 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" /> Voltar
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={proposal.status}
            disabled={busy}
            onChange={(event) => changeStatus(event.target.value)}
            className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:outline-none"
          >
            {PROPOSAL_STATUSES.map((status) => (
              <option key={status} value={status} className="bg-navy-950">
                {PROPOSAL_STATUS_LABELS[status]}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={copy}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
          >
            {copied ? (
              <Check className="h-4 w-4 text-emerald-300" />
            ) : (
              <Copy className="h-4 w-4" />
            )}{" "}
            {copied ? "Copiado!" : "Copiar mensagem"}
          </button>
          <button
            type="button"
            onClick={openWhatsApp}
            disabled={!publicUrl}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <MessageCircle className="h-4 w-4" /> Enviar no WhatsApp
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
          >
            <Printer className="h-4 w-4" /> Imprimir / PDF
          </button>
          {!proposal.dealId && (
            <button
              type="button"
              onClick={registerCrm}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50"
            >
              <Target className="h-4 w-4" /> Registrar no CRM
            </button>
          )}
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
          >
            <Pencil className="h-4 w-4" /> Editar
          </button>
          <button
            type="button"
            onClick={remove}
            disabled={busy}
            aria-label="Excluir proposta"
            className="inline-flex items-center gap-2 rounded-lg border border-red-500/30 px-3 py-2 text-sm font-medium text-red-300 transition-colors hover:bg-red-500/10 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
      {publicUrl ? (
        <div className="print-hide mx-auto mb-5 max-w-[1120px] rounded-xl border border-white/10 bg-white/5 p-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-navy-100/45">
            <Link2 className="h-3.5 w-3.5" /> Proposta digital compartilhável
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              readOnly
              value={publicUrl}
              onFocus={(event) => event.currentTarget.select()}
              className="w-full flex-1 rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-navy-100/70"
            />
            <a
              href={publicUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Abrir proposta
            </a>
          </div>
        </div>
      ) : null}
      <ProposalPreview
        proposal={proposal}
        company={company}
        strategicClients={strategicClients}
      />

      {editing && (
        <Modal title="Editar proposta" onClose={() => setEditing(false)}>
          <PropostaForm
            initial={proposal}
            onCancel={() => setEditing(false)}
            onSuccess={() => {
              setEditing(false);
              router.refresh();
            }}
          />
        </Modal>
      )}
    </div>
  );
}
