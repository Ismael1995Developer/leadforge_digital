import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PropostaDetail } from "@frontend/components/panel/propostas/PropostaDetail";
import {
  getProposalWithBillingStatus,
  buildProposalText,
  ensureProposalShareToken,
} from "@backend/lib/propostas/repository";
import { getCompanyInfo } from "@backend/lib/empresa/repository";
import { getStrategicClients } from "@backend/lib/clientes/repository";
import { PanelPage } from "@frontend/components/panel/PanelPage";

export const dynamic = "force-dynamic";

export default async function PropostaDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const proposal = await getProposalWithBillingStatus(id);

  if (!proposal) {
    return (
      <PanelPage>
        <Link
          href="/dashboard/propostas"
          className="mb-4 inline-flex items-center gap-2 text-sm text-navy-100/60 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Voltar
        </Link>
        <p className="text-navy-100/50">Proposta não encontrada.</p>
      </PanelPage>
    );
  }

  const shareableProposal = {
    ...(await ensureProposalShareToken(proposal.id)),
    // ensureProposalShareToken relê a linha e perderia a situação da cobrança.
    billingStatus: proposal.billingStatus,
  };
  const [company, strategicClients] = await Promise.all([
    getCompanyInfo(),
    getStrategicClients(),
  ]);

  return (
    <PropostaDetail
      proposal={shareableProposal}
      text={buildProposalText(shareableProposal)}
      company={company}
      strategicClients={strategicClients}
    />
  );
}
