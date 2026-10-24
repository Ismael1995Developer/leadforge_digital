import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProposalResponse } from "@website/components/public/propostas/ProposalResponse";
import { ProposalPreparing } from "@website/components/public/propostas/ProposalPreparing";
import {
  getProposalByShareToken,
  markSentByShareTokenDetailed,
  markViewedByShareToken,
  markExpiredIfPastDue,
} from "@backend/lib/propostas/repository";
import { getCompanyInfo } from "@backend/lib/empresa/repository";
import {
  initialChargeRepairNeeded,
  resolveProposalNextStep,
} from "@backend/lib/propostas/initial-charge-invoice";
import { getStrategicClients } from "@backend/lib/clientes/repository";
import { getClientLogoForEmbedding } from "@backend/lib/marca/client-brand";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { token } = await params;
  const proposal = await getProposalByShareToken(token);
  if (!proposal) return { title: "Proposta não encontrada" };

  return {
    title: `Proposta comercial | ${proposal.title}`,
    description: "Proposta comercial digital da LeadForge Digital.",
    robots: { index: false, follow: false },
  };
}

export default async function PublicProposalPage({ params }: Params) {
  const { token } = await params;
  let proposal = await getProposalByShareToken(token);
  if (!proposal) notFound();

  // Ordem importa: uma proposta vencida vai direto pra EXPIRED, mesmo que
  // esta seja a primeira vez que o link é aberto — nunca progride pra
  // SENT/VIEWED depois de vencer (§13).
  proposal = await markExpiredIfPastDue(proposal);

  // Hotfix final PR 7 (item 2, "link público não pode depender de F5"): se
  // um envio por e-mail estiver em andamento pra esta MESMA Proposal, o
  // advisory lock está ocupado — `markSentByShareTokenDetailed` nunca
  // segura esta requisição esperando (até 40s); devolve `busy` na hora, e a
  // página responde IMEDIATAMENTE com o estado de espera abaixo, que
  // re-tenta sozinho (`ProposalPreparing`) até o lock liberar.
  if (proposal.status === "DRAFT") {
    const outcome = await markSentByShareTokenDetailed(token);
    if (outcome.kind === "busy") {
      return (
        <main className="flex min-h-screen items-center justify-center bg-gradient-to-b from-slate-100 via-slate-50 to-slate-100 px-3 py-5 sm:px-6 sm:py-8">
          <ProposalPreparing />
        </main>
      );
    }
    if (outcome.kind === "transitioned" || outcome.kind === "current") {
      proposal = outcome.proposal;
    }
    // "not_applicable" (raríssimo: sumiu entre as duas leituras) segue com
    // o `proposal` já carregado acima, sem tentar nada — mesmo
    // comportamento de antes.
  }
  if (proposal.status === "SENT") {
    const viewed = await markViewedByShareToken(token);
    if (viewed) proposal = viewed;
  }

  const [company, strategicClients, clientLogo] = await Promise.all([
    getCompanyInfo(),
    getStrategicClients(),
    proposal.clientId
      ? getClientLogoForEmbedding(proposal.clientId)
      : Promise.resolve(null),
  ]);
  // Já aceita: no refresh/retorno, o CTA correto (pagar ou assinar).
  // GET é só leitura: se o aceite ficou sem cobrança, o cliente-side pede o
  // reparo por POST idempotente (o mesmo aceite repetido).
  const needsRepair = await initialChargeRepairNeeded(proposal).catch(
    () => false,
  );
  const initialNext = await resolveProposalNextStep(proposal).catch(() => null);
  const clientLogoUrl =
    proposal.clientId && clientLogo
      ? `/api/public/clientes/${proposal.clientId}/logo`
      : null;

  return (
    <main className="min-h-screen bg-gradient-to-b from-slate-100 via-slate-50 to-slate-100 px-3 py-5 sm:px-6 sm:py-8 print:bg-white print:p-0">
      <div className="print-hide mx-auto mb-6 max-w-[1120px] text-center">
        <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white/70 px-4 py-1.5 shadow-sm backdrop-blur-sm">
          <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">
            LeadForge Digital
          </span>
          <span className="h-3 w-px bg-slate-300" />
          <span className="text-[11px] text-slate-400">Proposta comercial</span>
        </div>
      </div>
      <ProposalResponse
        proposal={proposal}
        company={company}
        token={token}
        strategicClients={strategicClients}
        clientLogoUrl={clientLogoUrl}
        initialNext={initialNext}
        needsRepair={needsRepair}
      />
    </main>
  );
}
