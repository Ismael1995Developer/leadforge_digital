"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import {
  CheckCircle2,
  Clock,
  Mail,
  MessageCircle,
  Sparkles,
  XCircle,
} from "lucide-react";
import {
  ProposalPreview,
  type StrategicClient,
} from "@/components/panel/propostas/ProposalPreview";
import {
  computeFinalTotal,
  splitProposalAmounts,
} from "@/lib/propostas/status";
import type { ProposalDTO } from "@/lib/propostas/types";
import type { CompanyInfoDTO } from "@/lib/empresa/types";
import { validateProposalBillingPlanState } from "@/lib/propostas/billing-plan";
import { formatBps } from "@/lib/propostas/commercial-display";

type Action = "ACCEPT" | "DECLINE";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const V1_PAYMENT_METHODS: { id: string; label: string; hint?: string }[] = [
  { id: "pix", label: "Pix", hint: "5% de desconto" },
  { id: "credit_card", label: "Cartão de crédito" },
  { id: "boleto", label: "Boleto" },
];

export function ProposalResponse({
  proposal,
  company,
  token,
  strategicClients,
  clientLogoUrl,
}: {
  proposal: ProposalDTO;
  company: CompanyInfoDTO;
  token: string;
  strategicClients?: StrategicClient[];
  clientLogoUrl?: string | null;
}) {
  const v2Plan =
    proposal.billingPlanVersion === 2
      ? validateProposalBillingPlanState({
          billingPlanVersion: proposal.billingPlanVersion,
          contractTermMonths: proposal.contractTermMonths,
          recurringCadenceMonths: proposal.recurringCadenceMonths,
          setupInstallmentCount: proposal.setupInstallmentCount,
          setupInstallmentCadenceMonths: proposal.setupInstallmentCadenceMonths,
          commercialTermsSnapshot: proposal.commercialTermsSnapshot,
          items: proposal.items,
          discountPercent: proposal.discount,
        })
      : null;
  const v2Methods = proposal.commercialTermsSnapshot?.paymentMethods;
  const paymentMethods = v2Methods
    ? [
        v2Methods.pix.enabled
          ? {
              id: "pix",
              label: "Pix",
              hint:
                v2Methods.pix.discountBps > 0
                  ? `${formatBps(v2Methods.pix.discountBps)} de desconto`
                  : undefined,
            }
          : null,
        v2Methods.creditCard.enabled
          ? {
              id: "credit_card",
              label: "Cartão de crédito",
              hint: `até ${v2Methods.creditCard.maxInstallments}x`,
            }
          : null,
        v2Methods.boleto.enabled ? { id: "boleto", label: "Boleto" } : null,
      ].filter(
        (method): method is { id: string; label: string; hint?: string } =>
          method !== null,
      )
    : V1_PAYMENT_METHODS;
  const [status, setStatus] = useState(proposal.status);
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState(
    paymentMethods[0]?.id ?? "pix",
  );

  async function respond(action: Action) {
    if (
      action === "DECLINE" &&
      !window.confirm("Tem certeza que deseja recusar esta proposta?")
    ) {
      return;
    }
    setPending(action);
    setError(null);
    try {
      const res = await fetch(`/api/public/propostas/${token}/responder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          version: proposal.version,
          ...(action === "ACCEPT" ? { paymentMethod } : {}),
        }),
      });
      const data = (await res.json()) as {
        status?: ProposalDTO["status"];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "request failed");
      if (data.status) setStatus(data.status);
    } catch (e) {
      setError(
        e instanceof Error && e.message !== "request failed"
          ? e.message
          : "Não foi possível registrar sua resposta agora. Tente novamente em instantes.",
      );
    } finally {
      setPending(null);
    }
  }

  if (status === "ACCEPTED") {
    return (
      <ResponseScreen
        icon={
          <div className="relative">
            <div className="absolute inset-0 animate-ping rounded-full bg-emerald-400/30" />
            <CheckCircle2 className="relative h-20 w-20 text-emerald-500" />
          </div>
        }
        title="Proposta aceita!"
        message={`Obrigado${proposal.clientName ? `, ${proposal.clientName}` : ""}! Recebemos sua aprovação e nossa equipe já vai entrar em contato para os próximos passos.`}
        accent="emerald"
        company={company}
      />
    );
  }

  if (status === "REJECTED") {
    return (
      <ResponseScreen
        icon={<XCircle className="h-20 w-20 text-slate-400" />}
        title="Proposta recusada"
        message="Agradecemos o retorno. Se quiser conversar novamente no futuro, estamos à disposição."
        accent="slate"
        company={company}
      />
    );
  }

  if (status === "EXPIRED") {
    const lastValidDay = proposal.validUntil
      ? new Date(proposal.validUntil).toLocaleDateString("pt-BR", {
          timeZone: "UTC",
        })
      : null;
    return (
      <ResponseScreen
        icon={<Clock className="h-20 w-20 text-amber-500" />}
        title="Proposta expirada"
        message={
          lastValidDay
            ? `Esta proposta era válida até ${lastValidDay} e o prazo de validade expirou. Fale com a nossa equipe para receber uma nova.`
            : "O prazo de validade desta proposta já passou. Fale com a nossa equipe para receber uma nova."
        }
        accent="slate"
        company={company}
      />
    );
  }

  const showButtons = status === "SENT" || status === "VIEWED";
  const basePaymentTotal = v2Plan
    ? (v2Plan.cycles[0]?.totalCents ?? 0) / 100
    : proposal.total;
  const pixDiscountBps =
    v2Methods && paymentMethod === "pix" ? v2Methods.pix.discountBps : 0;
  const finalTotal = v2Plan
    ? basePaymentTotal * (1 - pixDiscountBps / 10_000)
    : computeFinalTotal(basePaymentTotal, paymentMethod);
  const hasDiscount = finalTotal !== basePaymentTotal;
  // Proposta com item avulso ADEMAIS do recorrente (Fase 9: mistura na mesma
  // proposta) — o cliente precisa ver essa cobrança extra ANTES de aceitar,
  // não só o valor recorrente (proposal.total só cobre a parte recorrente
  // quando há item recorrente — ver computeTotal/splitProposalAmounts).
  const amounts = splitProposalAmounts(proposal.items, proposal.discount ?? 0);
  const extraSetup =
    amounts.hasRecurring && amounts.setupNet > 0 ? amounts.setupNet : 0;

  return (
    <>
      <ProposalPreview
        proposal={proposal}
        company={company}
        strategicClients={strategicClients}
        clientLogoUrl={clientLogoUrl}
      />

      {showButtons && (
        <>
          <div className="print-hide h-52 sm:h-32" />

          <div className="print-hide fixed inset-x-0 bottom-0 z-50 border-t border-slate-200/60 bg-white/80 shadow-[0_-8px_30px_-12px_rgba(0,0,0,.12)] backdrop-blur-2xl">
            <div className="mx-auto max-w-[1120px] px-5 py-4">
              <div className="mb-3 flex flex-col items-center gap-2 border-b border-slate-200/60 pb-3 sm:flex-row sm:justify-between">
                <p className="text-xs font-semibold text-slate-500">
                  Forma de pagamento
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {paymentMethods.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setPaymentMethod(m.id)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all ${
                        paymentMethod === m.id
                          ? "border-blue-600 bg-blue-50 text-blue-700"
                          : "border-slate-300 text-slate-600 hover:border-slate-400"
                      }`}
                    >
                      {m.label}
                      {m.hint && (
                        <span className="ml-1 text-emerald-600">
                          ({m.hint})
                        </span>
                      )}
                    </button>
                  ))}
                  <span className="ml-1 text-sm font-bold text-navy-950">
                    {brl.format(finalTotal)}
                    {hasDiscount && (
                      <span className="ml-1.5 text-xs font-normal text-slate-400 line-through">
                        {brl.format(basePaymentTotal)}
                      </span>
                    )}
                    {!v2Plan && extraSetup > 0 && (
                      <span className="ml-1.5 block text-[11px] font-normal text-slate-500 sm:inline sm:ml-2">
                        + {brl.format(extraSetup)} de implantação/avulso
                      </span>
                    )}
                  </span>
                </div>
              </div>
              <div className="flex flex-col items-center justify-between gap-3 sm:flex-row sm:gap-4">
                <div className="text-center sm:text-left">
                  <p className="text-sm font-bold text-navy-950">
                    O que você achou desta proposta?
                  </p>
                  {error ? (
                    <p className="mt-0.5 text-xs text-red-600">{error}</p>
                  ) : (
                    <p className="mt-0.5 text-xs text-slate-500">
                      Sua resposta será enviada diretamente à nossa equipe.
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 gap-3">
                  <button
                    type="button"
                    onClick={() => respond("DECLINE")}
                    disabled={pending !== null}
                    className="rounded-xl border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-600 transition-all hover:border-slate-400 hover:bg-slate-50 active:scale-[.97] disabled:opacity-50"
                  >
                    {pending === "DECLINE" ? "Enviando..." : "Recusar"}
                  </button>
                  <button
                    type="button"
                    onClick={() => respond("ACCEPT")}
                    disabled={pending !== null}
                    className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-blue-700 px-7 py-2.5 text-sm font-bold text-white shadow-lg shadow-blue-600/25 transition-all hover:shadow-xl hover:shadow-blue-600/30 hover:brightness-110 active:scale-[.97] disabled:opacity-50"
                  >
                    <Sparkles className="h-4 w-4" />
                    {pending === "ACCEPT" ? "Enviando..." : "Aceitar proposta"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}

function ResponseScreen({
  icon,
  title,
  message,
  accent,
  company,
}: {
  icon: ReactNode;
  title: string;
  message: string;
  accent: "emerald" | "slate";
  company: CompanyInfoDTO;
}) {
  const gradientClass =
    accent === "emerald"
      ? "from-emerald-50 via-white to-blue-50"
      : "from-slate-50 via-white to-slate-50";

  return (
    <div
      className={`mx-auto flex min-h-[70vh] max-w-lg flex-col items-center justify-center rounded-[28px] bg-gradient-to-br ${gradientClass} px-8 py-16 text-center shadow-2xl shadow-black/10`}
    >
      {icon}
      <h1 className="mt-8 text-3xl font-bold tracking-tight text-navy-950">
        {title}
      </h1>
      <p className="mt-4 max-w-sm text-base leading-7 text-slate-600">
        {message}
      </p>
      <div className="mt-10 w-full max-w-xs space-y-3 border-t border-slate-200 pt-6 text-sm text-slate-500">
        <p className="flex items-center justify-center gap-2.5">
          <MessageCircle className="h-4.5 w-4.5 text-blue-600" />
          {company.phone}
        </p>
        <p className="flex items-center justify-center gap-2.5">
          <Mail className="h-4.5 w-4.5 text-blue-600" />
          {company.email}
        </p>
      </div>
    </div>
  );
}
