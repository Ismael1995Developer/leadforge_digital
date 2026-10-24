"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Briefcase,
  Check,
  Copy,
  ExternalLink,
  Fingerprint,
  History,
  Link2,
  MessageCircle,
  Pencil,
  Printer,
  RefreshCw,
  Send,
  Trash2,
} from "lucide-react";
import {
  CONTRACT_STATUSES,
  CONTRACT_STATUS_LABELS,
  type ContractDTO,
  type ContractVersionDTO,
} from "@backend/lib/contratos/types";
import { ContractPreview } from "./ContractPreview";
import { PanelPage } from "@frontend/components/panel/PanelPage";

interface ContractedServiceRow {
  id: string;
  serviceName: string;
  status: "ACTIVE" | "PAUSED" | "CANCELLED";
}

const CONTRACTED_SERVICE_STATUS_LABELS: Record<
  ContractedServiceRow["status"],
  string
> = {
  ACTIVE: "Ativo",
  PAUSED: "Pausado",
  CANCELLED: "Cancelado",
};

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export function ContractDetail({ contract }: { contract: ContractDTO }) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [sendResult, setSendResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [billingResult, setBillingResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [publicUrl, setPublicUrl] = useState("");
  const [editing, setEditing] = useState(false);
  const [contentDraft, setContentDraft] = useState(contract.content);
  const [versions, setVersions] = useState<ContractVersionDTO[]>([]);
  const [showVersions, setShowVersions] = useState(false);
  const [contractedServices, setContractedServices] = useState<
    ContractedServiceRow[]
  >([]);
  const [editingRenewal, setEditingRenewal] = useState(false);
  const [renewalPctDraft, setRenewalPctDraft] = useState(
    contract.renewalAdjustmentPct != null
      ? String(contract.renewalAdjustmentPct)
      : "",
  );

  useEffect(() => {
    if (contract.shareToken) {
      setPublicUrl(`${window.location.origin}/contrato/${contract.shareToken}`);
    }
  }, [contract.shareToken]);

  useEffect(() => {
    fetch(`/api/painel/contratos/${contract.id}/versoes`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.versions && setVersions(j.versions))
      .catch(() => {});
  }, [contract.id]);

  useEffect(() => {
    fetch(`/api/painel/contratos/${contract.id}/servicos-contratados`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.services && setContractedServices(j.services))
      .catch(() => {});
  }, [contract.id]);

  const whatsappUrl = () => {
    const message = [
      contract.clientName ? `Olá, ${contract.clientName}!` : "Olá!",
      `Seu contrato "${contract.title}" está disponível aqui: ${publicUrl}`,
    ].join("\n\n");
    const digits = (contract.clientWhatsapp ?? "").replace(/\D/g, "");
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
        ? `Acesse o contrato: ${publicUrl}`
        : contract.content;
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard pode ser bloqueado pelo navegador.
    }
  };

  const openWhatsApp = () => {
    if (!publicUrl) return;
    window.open(whatsappUrl(), "_blank", "noopener,noreferrer");
  };

  /**
   * Envia ou reenvia o contrato por e-mail. Uma falha de envio não é tratada
   * como erro fatal: o contrato continua aqui, com link para copiar — é
   * exatamente esse o caso em que o operador precisa do aviso e do botão de
   * reenviar, não de uma tela vazia.
   */
  const sendContract = async (resend = false) => {
    setBusy(true);
    setSendResult(null);
    try {
      const res = await fetch(
        `/api/painel/contratos/${contract.id}/enviar${resend ? "?resend=1" : ""}`,
        { method: "POST" },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setSendResult({
          ok: false,
          message: data?.error ?? "Não foi possível enviar o contrato.",
        });
        return;
      }
      setSendResult(
        data?.sent
          ? { ok: true, message: `Contrato enviado para ${data.sentTo}.` }
          : {
              ok: false,
              message: `${data?.error ?? "O e-mail não foi enviado."} O contrato continua disponível — copie o link abaixo ou tente reenviar.`,
            },
      );
      router.refresh();
    } catch {
      setSendResult({
        ok: false,
        message:
          "Falha de rede ao enviar. O contrato continua disponível para copiar o link ou reenviar.",
      });
    } finally {
      setBusy(false);
    }
  };

  /**
   * Recuperação administrativa: reprocessa a cobrança de um contrato já
   * ASSINADO cuja Invoice (RECURRING_FEE/SETUP) ficou faltando por uma falha
   * anterior. Idempotente — se já está tudo faturado, volta `created: 0` sem
   * efeito colateral.
   */
  const reprocessBilling = async () => {
    if (
      !window.confirm(
        "Reprocessar a cobrança deste contrato? Isso cria apenas as faturas que ainda faltam — nada que já existe é duplicado.",
      )
    ) {
      return;
    }
    setBusy(true);
    setBillingResult(null);
    try {
      const res = await fetch(
        `/api/painel/contratos/${contract.id}/reprocessar-cobranca`,
        { method: "POST" },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setBillingResult({
          ok: false,
          message: data?.error ?? "Não foi possível reprocessar a cobrança.",
        });
        return;
      }
      setBillingResult(
        data?.created > 0
          ? { ok: true, message: "Cobrança pendente regularizada." }
          : { ok: true, message: "Nenhuma cobrança pendente encontrada." },
      );
      router.refresh();
    } catch {
      setBillingResult({
        ok: false,
        message: "Não foi possível reprocessar a cobrança.",
      });
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async () => {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      // Clipboard pode ser bloqueado pelo navegador.
    }
  };

  const changeStatus = async (status: string) => {
    setBusy(true);
    try {
      await fetch(`/api/painel/contratos/${contract.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const saveContent = async () => {
    setBusy(true);
    try {
      await fetch(`/api/painel/contratos/${contract.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: contentDraft }),
      });
      setEditing(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const saveRenewalPct = async () => {
    setBusy(true);
    try {
      await fetch(`/api/painel/contratos/${contract.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ renewalAdjustmentPct: renewalPctDraft || "0" }),
      });
      setEditingRenewal(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/painel/contratos/${contract.id}`, {
        method: "DELETE",
      });
      if (res.ok) router.push("/dashboard/comercial");
    } finally {
      setBusy(false);
    }
  };

  return (
    <PanelPage>
      <div className="print-hide mx-auto mb-5 flex max-w-[860px] flex-wrap items-center justify-between gap-3">
        <Link
          href="/dashboard/comercial"
          className="inline-flex items-center gap-2 text-sm text-navy-100/60 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" /> Voltar
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={contract.status}
            disabled={busy}
            onChange={(event) => changeStatus(event.target.value)}
            className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:outline-none"
          >
            {CONTRACT_STATUSES.map((status) => (
              <option key={status} value={status} className="bg-navy-950">
                {CONTRACT_STATUS_LABELS[status]}
              </option>
            ))}
          </select>
          {contract.status === "DRAFT" && (
            <button
              type="button"
              onClick={() => sendContract(false)}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-400 disabled:opacity-50"
            >
              <Send className="h-4 w-4" /> Enviar contrato
            </button>
          )}
          {contract.status === "SENT" && (
            <button
              type="button"
              onClick={() => sendContract(true)}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-400 disabled:opacity-50"
            >
              <Send className="h-4 w-4" /> Reenviar contrato
            </button>
          )}
          {contract.status === "SIGNED" && (
            <button
              type="button"
              onClick={reprocessBilling}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50"
            >
              <RefreshCw className="h-4 w-4" /> Reprocessar cobrança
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
          <button
            type="button"
            onClick={() => {
              setContentDraft(contract.content);
              setEditing((v) => !v);
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
          >
            <Pencil className="h-4 w-4" />{" "}
            {editing ? "Cancelar edição" : "Editar"}
          </button>
          <button
            type="button"
            onClick={remove}
            disabled={busy}
            aria-label="Excluir contrato"
            className="inline-flex items-center gap-2 rounded-lg border border-red-500/30 px-3 py-2 text-sm font-medium text-red-300 transition-colors hover:bg-red-500/10 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
      {sendResult && (
        <div
          role="status"
          className={`print-hide mx-auto mb-5 max-w-[860px] rounded-xl border p-3 text-sm ${
            sendResult.ok
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : "border-amber-500/30 bg-amber-500/10 text-amber-200"
          }`}
        >
          {sendResult.message}
        </div>
      )}
      {billingResult && (
        <div
          role="status"
          className={`print-hide mx-auto mb-5 max-w-[860px] rounded-xl border p-3 text-sm ${
            billingResult.ok
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : "border-amber-500/30 bg-amber-500/10 text-amber-200"
          }`}
        >
          {billingResult.message}
        </div>
      )}

      {publicUrl ? (
        <div className="print-hide mx-auto mb-5 max-w-[860px] rounded-xl border border-white/10 bg-white/5 p-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-navy-100/45">
            <Link2 className="h-3.5 w-3.5" /> Link de assinatura
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              readOnly
              value={publicUrl}
              onFocus={(event) => event.currentTarget.select()}
              className="w-full flex-1 rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-navy-100/70"
            />
            <button
              type="button"
              onClick={copyLink}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5"
            >
              {linkCopied ? (
                <Check className="h-3.5 w-3.5 text-emerald-300" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}{" "}
              {linkCopied ? "Copiado!" : "Copiar link"}
            </button>
            <a
              href={publicUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Abrir contrato
            </a>
          </div>
          {contract.status === "SENT" && contract.signatureDeadline && (
            <p className="mt-2 text-xs text-navy-100/50">
              Prazo para assinatura:{" "}
              <strong className="text-navy-100/80">
                {new Date(contract.signatureDeadline).toLocaleString("pt-BR", {
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </strong>
              . Nenhuma cobrança é emitida antes da assinatura.
            </p>
          )}
        </div>
      ) : null}

      {/* Reajuste de renovação (§16) — não sai no contrato impresso */}
      {contract.autoRenew && (
        <div className="print-hide mx-auto mb-5 max-w-[860px] rounded-xl border border-white/10 bg-white/5 p-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-navy-100/45">
            Renovação automática
          </p>
          {editingRenewal ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                className="w-full flex-1 rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none sm:max-w-[220px]"
                placeholder="Reajuste % (0 = sem reajuste)"
                inputMode="decimal"
                value={renewalPctDraft}
                onChange={(e) => setRenewalPctDraft(e.target.value)}
              />
              <button
                type="button"
                onClick={saveRenewalPct}
                disabled={busy}
                className="rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-orange-400 disabled:opacity-50"
              >
                Salvar
              </button>
              <button
                type="button"
                onClick={() => setEditingRenewal(false)}
                className="rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-navy-100/60 hover:text-white"
              >
                Cancelar
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between">
              <p className="text-sm text-navy-100/70">
                Reajuste a cada renovação:{" "}
                <span className="font-medium text-white">
                  {contract.renewalAdjustmentPct
                    ? `${contract.renewalAdjustmentPct}%`
                    : "sem reajuste"}
                </span>
              </p>
              <button
                type="button"
                onClick={() => setEditingRenewal(true)}
                className="text-xs font-medium text-navy-100/60 hover:text-white"
              >
                Editar
              </button>
            </div>
          )}
        </div>
      )}

      {/* Auditoria da assinatura interna (§15) — não sai no contrato impresso */}
      {contract.signedAt && (
        <div className="print-hide mx-auto mb-5 max-w-[860px] rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-4 text-sm text-emerald-200">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-300/80">
            <Fingerprint className="h-3.5 w-3.5" /> Auditoria da assinatura
          </p>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            <p>
              Assinado em {new Date(contract.signedAt).toLocaleString("pt-BR")}
            </p>
            <p>Versão assinada: v{contract.signedVersion ?? "—"}</p>
            <p>Signatário: {contract.signedByName ?? "—"}</p>
            <p>CPF/CNPJ informado: {contract.signedByDocument ?? "—"}</p>
            <p>IP: {contract.signedIp ?? "—"}</p>
          </div>
          {contract.signedUserAgent && (
            <p className="mt-1.5 truncate text-[11px] text-emerald-200/60">
              {contract.signedUserAgent}
            </p>
          )}
        </div>
      )}

      {/* Serviços contratados gerados pela ativação automática (§17-19) */}
      {contractedServices.length > 0 && (
        <div className="print-hide mx-auto mb-5 max-w-[860px] rounded-xl border border-white/10 bg-white/5 p-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-navy-100/45">
            <Briefcase className="h-3.5 w-3.5" /> Serviços contratados (ativação
            automática)
          </p>
          <ul className="space-y-1">
            {contractedServices.map((s) => (
              <li
                key={s.id}
                className="flex items-center justify-between text-sm text-navy-100/70"
              >
                <span>{s.serviceName}</span>
                <span className="text-xs text-navy-100/40">
                  {CONTRACTED_SERVICE_STATUS_LABELS[s.status]}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Histórico de versões (§15) */}
      {versions.length > 0 && (
        <div className="print-hide mx-auto mb-5 max-w-[860px]">
          <button
            type="button"
            onClick={() => setShowVersions((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-navy-100/60 hover:text-white"
          >
            <History className="h-3.5 w-3.5" />
            Histórico de versões ({versions.length}) {showVersions ? "−" : "+"}
          </button>
          {showVersions && (
            <ul className="mt-2 divide-y divide-white/5 rounded-lg border border-white/10">
              {versions.map((v) => (
                <li
                  key={v.id}
                  className="flex items-center justify-between px-3 py-2 text-sm"
                >
                  <span className="text-navy-100/70">
                    v{v.version} · {CONTRACT_STATUS_LABELS[v.snapshot.status]}
                  </span>
                  <span className="text-navy-100/50">
                    {brl.format(v.snapshot.totalValue)} ·{" "}
                    {new Date(v.createdAt).toLocaleDateString("pt-BR")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {editing ? (
        <div className="print-hide mx-auto max-w-[860px] space-y-3">
          <textarea
            rows={28}
            value={contentDraft}
            onChange={(e) => setContentDraft(e.target.value)}
            className="w-full rounded-xl border border-white/10 bg-navy-950/60 p-4 font-mono text-xs leading-6 text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40"
          />
          <div className="flex justify-end">
            <button
              type="button"
              onClick={saveContent}
              disabled={busy}
              className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
            >
              {busy ? "Salvando..." : "Salvar alterações"}
            </button>
          </div>
        </div>
      ) : (
        <ContractPreview contract={contract} />
      )}
    </PanelPage>
  );
}
