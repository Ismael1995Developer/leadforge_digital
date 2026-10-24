"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import {
  CheckCircle2,
  Mail,
  MessageCircle,
  PenLine,
  XCircle,
} from "lucide-react";
import { ContractPreview } from "@frontend/components/panel/comercial/ContractPreview";
import {
  NextStepAction,
  type NextStepView,
} from "@website/components/public/NextStepAction";
import type { ContractDTO } from "@backend/lib/contratos/types";
import type { CompanyInfoDTO } from "@backend/lib/empresa/types";

export function ContractSignature({
  contract,
  company,
  token,
  initialNext,
}: {
  contract: ContractDTO;
  company: CompanyInfoDTO;
  token: string;
  /** Próximo passo resolvido no servidor (contrato já assinado ao abrir). */
  initialNext?: NextStepView | null;
}) {
  const [status, setStatus] = useState(contract.status);
  const [next, setNext] = useState<NextStepView | null>(initialNext ?? null);
  const [justSigned, setJustSigned] = useState(false);
  const [signedByName, setSignedByName] = useState("");
  const [signedByDocument, setSignedByDocument] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sign() {
    if (!signedByName.trim()) {
      setError("Informe seu nome completo para assinar.");
      return;
    }

    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/public/contratos/${token}/assinar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signedByName,
          signedByDocument: signedByDocument || undefined,
        }),
      });
      const data = (await res.json()) as {
        status?: ContractDTO["status"];
        next?: NextStepView;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "request failed");
      if (data.status) setStatus(data.status);
      setNext(data.next ?? null);
      setJustSigned(true);
    } catch (e) {
      setError(
        e instanceof Error && e.message !== "request failed"
          ? e.message
          : "Não foi possível registrar a assinatura agora. Tente novamente em instantes.",
      );
    } finally {
      setPending(false);
    }
  }

  if (status === "SIGNED") {
    return (
      <ResponseScreen
        icon={
          <div className="relative">
            <div className="absolute inset-0 animate-ping rounded-full bg-emerald-400/30" />
            <CheckCircle2 className="relative h-20 w-20 text-emerald-500" />
          </div>
        }
        title="Contrato assinado!"
        message={
          next?.kind === "PAYMENT"
            ? "Assinatura registrada com sucesso. Falta apenas o pagamento da cobrança inicial, que também foi enviada para o seu e-mail."
            : "Assinatura registrada com sucesso. Nossa equipe já foi notificada e vai dar continuidade aos próximos passos."
        }
        action={<NextStepAction next={next} autoRedirect={justSigned} />}
        accent="emerald"
        company={company}
      />
    );
  }

  if (status === "CANCELLED") {
    return (
      <ResponseScreen
        icon={<XCircle className="h-20 w-20 text-slate-400" />}
        title="Contrato indisponível"
        message="Este contrato foi cancelado e não está mais disponível para assinatura. Fale com a nossa equipe se tiver dúvidas."
        accent="slate"
        company={company}
      />
    );
  }

  const showForm = status === "SENT";

  return (
    <>
      <ContractPreview contract={contract} />

      {showForm && (
        <>
          <div className="print-hide h-72 sm:h-48" />

          <div className="print-hide fixed inset-x-0 bottom-0 z-50 border-t border-slate-200/60 bg-white/80 shadow-[0_-8px_30px_-12px_rgba(0,0,0,.12)] backdrop-blur-2xl">
            <div className="mx-auto max-w-[860px] px-5 py-4">
              <p className="mb-3 text-sm font-bold text-navy-950">
                Assinatura do contrato
              </p>
              <div className="mb-3 grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  placeholder="Seu nome completo *"
                  value={signedByName}
                  onChange={(e) => setSignedByName(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
                <input
                  type="text"
                  placeholder="CPF/CNPJ (opcional)"
                  value={signedByDocument}
                  onChange={(e) => setSignedByDocument(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div className="flex flex-col items-center justify-between gap-3 sm:flex-row">
                <div className="text-center sm:text-left">
                  {error ? (
                    <p className="text-xs text-red-600">{error}</p>
                  ) : (
                    <p className="text-xs text-slate-500">
                      Ao assinar, você confirma que leu e concorda com os termos
                      acima.
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={sign}
                  disabled={pending}
                  className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-blue-700 px-7 py-2.5 text-sm font-bold text-white shadow-lg shadow-blue-600/25 transition-all hover:shadow-xl hover:shadow-blue-600/30 hover:brightness-110 active:scale-[.97] disabled:opacity-50"
                >
                  <PenLine className="h-4 w-4" />
                  {pending ? "Assinando..." : "Assinar contrato"}
                </button>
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
  action,
}: {
  icon: ReactNode;
  title: string;
  message: string;
  accent: "emerald" | "slate";
  company: CompanyInfoDTO;
  action?: ReactNode;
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
      {action}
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
