"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Copy, Check, Printer, Trash2, Target } from "lucide-react";
import {
  PROPOSAL_STATUSES,
  PROPOSAL_STATUS_LABELS,
  type ProposalDTO,
} from "@/lib/propostas/types";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export function PropostaDetail({
  proposal,
  text,
}: {
  proposal: ProposalDTO;
  text: string;
}) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore */
    }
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
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link
          href="/dashboard/propostas"
          className="inline-flex items-center gap-2 text-sm text-navy-100/60 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Voltar
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={proposal.status}
            disabled={busy}
            onChange={(e) => changeStatus(e.target.value)}
            className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:outline-none"
          >
            {PROPOSAL_STATUSES.map((s) => (
              <option key={s} value={s} className="bg-navy-950">
                {PROPOSAL_STATUS_LABELS[s]}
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
            )}
            {copied ? "Copiado!" : "Copiar (WhatsApp)"}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
          >
            <Printer className="h-4 w-4" />
            Imprimir / PDF
          </button>
          {!proposal.dealId && (
            <button
              type="button"
              onClick={registerCrm}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50"
            >
              <Target className="h-4 w-4" />
              Registrar no CRM
            </button>
          )}
          <button
            type="button"
            onClick={remove}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg border border-red-500/30 px-3 py-2 text-sm font-medium text-red-300 transition-colors hover:bg-red-500/10 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Folha da proposta */}
      <div className="mx-auto max-w-2xl rounded-2xl border border-white/10 bg-white/5 p-8 print:border-0 print:bg-white print:text-black">
        <div className="mb-6 flex items-start justify-between">
          <div>
            <h1 className="text-2xl font-bold text-white print:text-black">
              {proposal.title}
            </h1>
            {proposal.clientName && (
              <p className="mt-1 text-sm text-navy-100/60 print:text-gray-600">
                Para: {proposal.clientName}
              </p>
            )}
          </div>
          <span className="rounded-full bg-white/10 px-3 py-1 text-xs text-navy-100/70 print:hidden">
            {PROPOSAL_STATUS_LABELS[proposal.status]}
          </span>
        </div>

        <div className="space-y-2">
          {proposal.items.length === 0 ? (
            <p className="text-sm text-navy-100/40 print:text-gray-500">
              Sem itens — edite a proposta para incluir combos/serviços.
            </p>
          ) : (
            proposal.items.map((it, i) => (
              <div
                key={`${it.refId}-${i}`}
                className="flex items-center justify-between border-b border-white/5 py-2 text-sm print:border-gray-200"
              >
                <span className="text-white print:text-black">
                  {it.name}
                  <span className="ml-2 text-[11px] uppercase text-navy-100/30 print:text-gray-400">
                    {it.kind === "combo" ? "combo" : "serviço"}
                  </span>
                </span>
                <span className="text-navy-100/70 print:text-black">
                  {it.price > 0 ? brl.format(it.price) : "—"}
                </span>
              </div>
            ))
          )}
        </div>

        {proposal.discount && proposal.discount > 0 ? (
          <div className="mt-3 flex justify-between text-sm text-navy-100/60 print:text-gray-600">
            <span>Desconto</span>
            <span>-{brl.format(proposal.discount)}</span>
          </div>
        ) : null}

        <div className="mt-3 flex items-center justify-between border-t border-white/10 pt-3 print:border-gray-300">
          <span className="font-semibold text-white print:text-black">
            Total
          </span>
          <span className="text-xl font-bold text-emerald-300 print:text-black">
            {brl.format(proposal.total)}
          </span>
        </div>

        {proposal.validUntil && (
          <p className="mt-4 text-xs text-navy-100/50 print:text-gray-500">
            Válida até{" "}
            {new Date(proposal.validUntil).toLocaleDateString("pt-BR", {
              timeZone: "UTC",
            })}
          </p>
        )}

        {proposal.notes && (
          <p className="mt-4 whitespace-pre-wrap text-sm text-navy-100/70 print:text-gray-700">
            {proposal.notes}
          </p>
        )}
      </div>
    </div>
  );
}
