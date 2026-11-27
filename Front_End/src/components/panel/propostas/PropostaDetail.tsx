"use client";

import { BillingStatusBadges } from "./BillingStatusBadges";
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
  Send,
  Target,
  Trash2,
  Calculator,
  ShieldAlert,
  ShieldCheck,
  History,
  Loader2,
  Fingerprint,
} from "lucide-react";
import {
  PROPOSAL_STATUSES,
  PROPOSAL_STATUS_LABELS,
  type ProposalPanelDTO,
  type ProposalVersionDTO,
} from "@backend/lib/propostas/types";
import type { CompanyInfoDTO } from "@backend/lib/empresa/types";
import { Modal } from "@frontend/components/panel/Modal";
import { PropostaForm } from "./PropostaForm";
import { ProposalPreview, type StrategicClient } from "./ProposalPreview";
import { PanelPage } from "@frontend/components/panel/PanelPage";

const brlFmt = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const pctFmt = (f: number) =>
  `${(f * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  pix: "Pix",
  credit_card: "Cartão de crédito",
  debit_card: "Cartão de débito",
  boleto: "Boleto",
};

export function PropostaDetail({
  proposal,
  text,
  company,
  strategicClients,
}: {
  proposal: ProposalPanelDTO;
  text: string;
  company: CompanyInfoDTO;
  strategicClients?: StrategicClient[];
}) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [publicUrl, setPublicUrl] = useState("");
  const [editing, setEditing] = useState(false);
  const [versions, setVersions] = useState<ProposalVersionDTO[]>([]);
  const [showVersions, setShowVersions] = useState(false);
  const [approving, setApproving] = useState(false);
  const [approveError, setApproveError] = useState<string | null>(null);
  const [realizedHours, setRealizedHours] = useState(
    proposal.realizedHours != null ? String(proposal.realizedHours) : "",
  );
  const [realizedCost, setRealizedCost] = useState(
    proposal.realizedCost != null ? String(proposal.realizedCost) : "",
  );
  const [savingActuals, setSavingActuals] = useState(false);
  const [actualsSaved, setActualsSaved] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [sendEmailError, setSendEmailError] = useState<string | null>(null);
  const [sendEmailSuccess, setSendEmailSuccess] = useState(false);

  useEffect(() => {
    if (proposal.shareToken) {
      setPublicUrl(`${window.location.origin}/proposta/${proposal.shareToken}`);
    }
  }, [proposal.shareToken]);

  useEffect(() => {
    fetch(`/api/painel/propostas/${proposal.id}/versoes`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.versions && setVersions(j.versions))
      .catch(() => {});
  }, [proposal.id]);

  const approve = async () => {
    setApproving(true);
    setApproveError(null);
    try {
      const res = await fetch(`/api/painel/propostas/${proposal.id}/aprovar`, {
        method: "POST",
      });
      if (res.status === 403) {
        setApproveError("Apenas administradores podem aprovar.");
        return;
      }
      if (!res.ok)
        throw new Error((await res.json()).error || "Erro ao aprovar");
      router.refresh();
    } catch (e) {
      setApproveError(e instanceof Error ? e.message : "Erro ao aprovar");
    } finally {
      setApproving(false);
    }
  };

  const saveActuals = async () => {
    setSavingActuals(true);
    setActualsSaved(false);
    try {
      await fetch(`/api/painel/propostas/${proposal.id}/realizado`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          realizedHours: realizedHours === "" ? null : realizedHours,
          realizedCost: realizedCost === "" ? null : realizedCost,
        }),
      });
      setActualsSaved(true);
      setTimeout(() => setActualsSaved(false), 2000);
      router.refresh();
    } finally {
      setSavingActuals(false);
    }
  };

  // Previsto × realizado a partir do snapshot congelado.
  const snap = proposal.calculationSnapshot;
  const rHours = Number(String(realizedHours).replace(",", ".")) || 0;
  const rCost = Number(String(realizedCost).replace(",", ".")) || 0;
  const realizedTotalCost = snap ? rHours * snap.hourlyCost + rCost : 0;
  // SLA só está embutido no preço quando o tier vendido foi o premium.
  const slaFactor =
    snap && snap.selectedTier === "premium" ? 1 + snap.slaPct : 1;
  const realizedMargin =
    snap && proposal.total > 0
      ? 1 -
        snap.taxRate -
        snap.commission -
        (snap.financialFee ?? 0) -
        realizedTotalCost / (proposal.total / slaFactor)
      : null;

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
  // pública só aparece com status "Enviada"/"Visualizada" (ver
  // ProposalResponse.tsx). Sem isto, compartilhar o link de uma proposta
  // ainda em rascunho mostra tudo pro cliente, mas sem nenhum jeito de
  // responder. Marca como enviada no primeiro compartilhamento de verdade
  // (copiar ou WhatsApp) — silencioso, não bloqueia a ação principal se
  // falhar. Usa a mesma rota do botão explícito "Enviar proposta" (§13).
  const markSentIfDraft = () => {
    if (proposal.status !== "DRAFT") return;
    sendProposal();
  };

  const sendProposal = () => {
    fetch(`/api/painel/propostas/${proposal.id}/enviar`, { method: "POST" })
      .then(() => router.refresh())
      .catch(() => {});
  };

  // Ação explícita "Enviar/Reenviar e-mail" (PR 7) — distinta de
  // `sendProposal` acima: essa realmente manda o e-mail com o link e só
  // então aciona a transição SENT (ver lib/propostas.sendProposalByEmail).
  // `markSentIfDraft`/`sendProposal` continuam usados só pelos gatilhos
  // implícitos de copiar link/WhatsApp, sem mudança.
  const sendProposalEmail = async () => {
    setSendingEmail(true);
    setSendEmailError(null);
    setSendEmailSuccess(false);
    try {
      const res = await fetch(
        `/api/painel/propostas/${proposal.id}/enviar-email`,
        { method: "POST" },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error ?? "Não foi possível enviar o e-mail.");
      }
      if (data?.sent) {
        setSendEmailSuccess(true);
        router.refresh();
      } else {
        setSendEmailError(data?.error ?? "Não foi possível enviar o e-mail.");
      }
    } catch (err) {
      setSendEmailError(
        err instanceof Error
          ? err.message
          : "Não foi possível enviar o e-mail.",
      );
    } finally {
      setSendingEmail(false);
    }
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
    <PanelPage>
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
          <BillingStatusBadges billingStatus={proposal.billingStatus} />
          {proposal.journeyLabel ? (
            <span className="rounded-full border border-white/15 px-3 py-1 text-xs text-navy-100/80">
              {proposal.journeyLabel}
            </span>
          ) : null}
          {(proposal.status === "DRAFT" ||
            proposal.status === "SENT" ||
            proposal.status === "VIEWED") && (
            <button
              type="button"
              onClick={sendProposalEmail}
              disabled={sendingEmail}
              title={
                proposal.clientEmail
                  ? `Enviar para ${proposal.clientEmail}`
                  : "Cliente sem e-mail cadastrado"
              }
              className="inline-flex items-center gap-2 rounded-lg bg-blue-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-400 disabled:opacity-50"
            >
              {sendingEmail ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}{" "}
              {sendingEmail
                ? "Enviando..."
                : proposal.status === "DRAFT"
                  ? "Enviar por e-mail"
                  : "Reenviar e-mail"}
            </button>
          )}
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
          <p className="mt-2 text-xs text-navy-100/50">
            {proposal.clientEmail
              ? `E-mail cadastrado: ${proposal.clientEmail}`
              : "Cliente sem e-mail cadastrado — não é possível enviar por e-mail."}
          </p>
          {sendEmailError && (
            <p className="mt-1 text-xs text-red-400">{sendEmailError}</p>
          )}
          {sendEmailSuccess && (
            <p className="mt-1 text-xs text-emerald-300">
              E-mail enviado
              {proposal.clientEmail ? ` para ${proposal.clientEmail}` : ""}.
            </p>
          )}
        </div>
      ) : null}
      {/* Auditoria do aceite público (§13) — não sai na proposta impressa */}
      {proposal.acceptedAt && (
        <div className="print-hide mx-auto mb-5 max-w-[1120px] rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-4 text-sm text-emerald-200">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-300/80">
            <Fingerprint className="h-3.5 w-3.5" /> Auditoria do aceite
          </p>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            <p>
              Aceita em {new Date(proposal.acceptedAt).toLocaleString("pt-BR")}
            </p>
            <p>Versão aceita: v{proposal.acceptedVersion ?? "—"}</p>
            <p>IP: {proposal.acceptedIp ?? "—"}</p>
            <p>
              Forma de pagamento:{" "}
              {PAYMENT_METHOD_LABELS[proposal.paymentMethod ?? ""] ??
                proposal.paymentMethod ??
                "—"}
            </p>
          </div>
          {proposal.acceptedUserAgent && (
            <p className="mt-1.5 truncate text-[11px] text-emerald-200/60">
              {proposal.acceptedUserAgent}
            </p>
          )}
        </div>
      )}
      {/* Painel INTERNO (Precifica Fase 4) — não sai na proposta impressa (§21) */}
      {(proposal.calculationSnapshot || proposal.requiresApproval) && (
        <div className="print-hide mx-auto mb-5 max-w-[1120px] space-y-4 rounded-xl border border-white/10 bg-white/5 p-4">
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-navy-100/45">
            <Calculator className="h-3.5 w-3.5" /> Cálculo interno (não aparece
            para o cliente)
          </p>

          {/* Aprovação de desconto */}
          {proposal.requiresApproval &&
            (proposal.approvedAt ? (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-3 text-sm text-emerald-200">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                Desconto aprovado em{" "}
                {new Date(proposal.approvedAt).toLocaleString("pt-BR")}.
              </div>
            ) : (
              <div className="flex flex-col gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 p-3 text-sm text-amber-200 sm:flex-row sm:items-center sm:justify-between">
                <span className="inline-flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  Margem abaixo da mínima — exige aprovação administrativa.
                </span>
                <button
                  type="button"
                  onClick={approve}
                  disabled={approving}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-navy-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {approving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  )}
                  Aprovar desconto
                </button>
              </div>
            ))}
          {approveError && (
            <p className="text-xs text-red-400">{approveError}</p>
          )}

          {/* Retrato do cálculo */}
          {proposal.calculationSnapshot && (
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-white/10 bg-navy-950/40 p-3">
                <p className="text-[11px] text-navy-100/50">Custo total</p>
                <p className="text-lg font-bold text-white">
                  {brlFmt.format(proposal.calculationSnapshot.totalCost)}
                </p>
                <p className="text-[11px] text-navy-100/40">
                  {proposal.calculationSnapshot.hours}h ×{" "}
                  {brlFmt.format(proposal.calculationSnapshot.hourlyCost)}/h
                </p>
              </div>
              <div className="rounded-lg border border-white/10 bg-navy-950/40 p-3">
                <p className="text-[11px] text-navy-100/50">
                  Preço final ({proposal.calculationSnapshot.selectedTier})
                </p>
                <p className="text-lg font-bold text-orange-300">
                  {brlFmt.format(proposal.calculationSnapshot.finalPrice)}
                </p>
                {proposal.calculationSnapshot.discount > 0 && (
                  <p className="text-[11px] text-navy-100/40">
                    desconto{" "}
                    {brlFmt.format(proposal.calculationSnapshot.discount)}
                  </p>
                )}
              </div>
              <div className="rounded-lg border border-white/10 bg-navy-950/40 p-3">
                <p className="text-[11px] text-navy-100/50">Margem final</p>
                <p
                  className={`text-lg font-bold ${
                    proposal.calculationSnapshot.requiresApproval
                      ? "text-red-300"
                      : "text-emerald-300"
                  }`}
                >
                  {pctFmt(proposal.calculationSnapshot.effectiveMargin)}
                </p>
                <p className="text-[11px] text-navy-100/40">
                  mín {pctFmt(proposal.calculationSnapshot.margins.minima)}
                </p>
              </div>
            </div>
          )}

          {/* Rentabilidade real: previsto × realizado (Fase 5) */}
          {snap && (
            <div className="rounded-lg border border-white/10 bg-navy-950/40 p-3">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-navy-100/50">
                Rentabilidade real (previsto × realizado)
              </p>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <label className="mb-1 block text-[11px] text-navy-100/50">
                    Horas realizadas (previsto {snap.hours}h)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={realizedHours}
                    onChange={(e) => setRealizedHours(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none"
                  />
                </div>
                <div className="flex-1">
                  <label className="mb-1 block text-[11px] text-navy-100/50">
                    Custos reais (R$)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={realizedCost}
                    onChange={(e) => setRealizedCost(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={saveActuals}
                  disabled={savingActuals}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow disabled:opacity-50"
                >
                  {savingActuals ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : actualsSaved ? (
                    <Check className="h-4 w-4" />
                  ) : null}
                  {actualsSaved ? "Salvo!" : "Lançar realizado"}
                </button>
              </div>
              {rHours > 0 && (
                <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
                  <div>
                    <p className="text-[11px] text-navy-100/50">
                      Custo previsto
                    </p>
                    <p className="font-semibold text-white">
                      {brlFmt.format(snap.totalCost)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-navy-100/50">
                      Custo realizado
                    </p>
                    <p
                      className={`font-semibold ${
                        realizedTotalCost > snap.totalCost
                          ? "text-red-300"
                          : "text-emerald-300"
                      }`}
                    >
                      {brlFmt.format(realizedTotalCost)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-navy-100/50">Margem real</p>
                    <p
                      className={`font-semibold ${
                        realizedMargin != null &&
                        realizedMargin < snap.margins.minima
                          ? "text-red-300"
                          : "text-emerald-300"
                      }`}
                    >
                      {realizedMargin != null ? pctFmt(realizedMargin) : "—"}
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Histórico de versões */}
          {versions.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setShowVersions((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-navy-100/60 hover:text-white"
              >
                <History className="h-3.5 w-3.5" />
                Histórico de versões ({versions.length}){" "}
                {showVersions ? "−" : "+"}
              </button>
              {showVersions && (
                <ul className="mt-2 divide-y divide-white/5 rounded-lg border border-white/10">
                  {versions.map((v) => (
                    <li
                      key={v.id}
                      className="flex items-center justify-between px-3 py-2 text-sm"
                    >
                      <span className="text-navy-100/70">
                        v{v.version} · {v.snapshot.title}
                      </span>
                      <span className="text-navy-100/50">
                        {brlFmt.format(v.snapshot.total)} ·{" "}
                        {new Date(v.createdAt).toLocaleDateString("pt-BR")}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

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
    </PanelPage>
  );
}
