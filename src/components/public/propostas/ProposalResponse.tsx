"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { CheckCircle2, Mail, MessageCircle, XCircle } from "lucide-react";
import { ProposalPreview } from "@/components/panel/propostas/ProposalPreview";
import type { ProposalDTO } from "@/lib/propostas/types";
import type { CompanyInfoDTO } from "@/lib/empresa/types";

type Action = "ACCEPT" | "DECLINE";

export function ProposalResponse({
  proposal,
  company,
  token,
}: {
  proposal: ProposalDTO;
  company: CompanyInfoDTO;
  token: string;
}) {
  const [status, setStatus] = useState(proposal.status);
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);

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
        body: JSON.stringify({ action }),
      });
      if (!res.ok) throw new Error("request failed");
      const data = (await res.json()) as { status: ProposalDTO["status"] };
      setStatus(data.status);
    } catch {
      setError(
        "Não foi possível registrar sua resposta agora. Tente novamente em instantes.",
      );
    } finally {
      setPending(null);
    }
  }

  if (status === "ACCEPTED") {
    return (
      <ResponseScreen
        icon={<CheckCircle2 className="h-16 w-16 text-emerald-500" />}
        title="Proposta aceita!"
        message={`Obrigado${proposal.clientName ? `, ${proposal.clientName}` : ""}! Recebemos sua aprovação e nossa equipe já vai entrar em contato para os próximos passos.`}
        company={company}
      />
    );
  }

  if (status === "REJECTED") {
    return (
      <ResponseScreen
        icon={<XCircle className="h-16 w-16 text-slate-400" />}
        title="Proposta recusada"
        message="Agradecemos o retorno. Se quiser conversar novamente no futuro, estamos à disposição."
        company={company}
      />
    );
  }

  return (
    <>
      <ProposalPreview proposal={proposal} company={company} />
      {status === "SENT" ? (
        <div className="print-hide mx-auto mt-6 flex max-w-[1120px] flex-col items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-lg sm:flex-row">
          <div>
            <p className="text-sm font-semibold text-navy-950">
              O que você achou desta proposta?
            </p>
            {error ? (
              <p className="mt-1 text-xs text-red-600">{error}</p>
            ) : null}
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => respond("DECLINE")}
              disabled={pending !== null}
              className="rounded-xl border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
            >
              {pending === "DECLINE" ? "Enviando..." : "Recusar"}
            </button>
            <button
              type="button"
              onClick={() => respond("ACCEPT")}
              disabled={pending !== null}
              className="rounded-xl bg-blue-600 px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-blue-600/30 transition hover:bg-blue-700 disabled:opacity-50"
            >
              {pending === "ACCEPT" ? "Enviando..." : "Aceitar proposta"}
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}

function ResponseScreen({
  icon,
  title,
  message,
  company,
}: {
  icon: ReactNode;
  title: string;
  message: string;
  company: CompanyInfoDTO;
}) {
  return (
    <div className="mx-auto flex max-w-lg flex-col items-center rounded-[28px] bg-white px-8 py-14 text-center shadow-2xl shadow-black/10">
      {icon}
      <h1 className="mt-6 text-2xl font-bold text-navy-950">{title}</h1>
      <p className="mt-3 text-sm leading-6 text-slate-600">{message}</p>
      <div className="mt-8 space-y-2 border-t border-slate-100 pt-6 text-xs text-slate-500">
        <p className="flex items-center justify-center gap-2">
          <MessageCircle className="h-4 w-4 text-blue-600" /> {company.phone}
        </p>
        <p className="flex items-center justify-center gap-2">
          <Mail className="h-4 w-4 text-blue-600" /> {company.email}
        </p>
      </div>
    </div>
  );
}
