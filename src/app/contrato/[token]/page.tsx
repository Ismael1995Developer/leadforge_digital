import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ContractSignature } from "@website/components/public/contratos/ContractSignature";
import {
  getContractByShareToken,
  markSentByShareToken,
} from "@backend/lib/contratos/repository";
import { getCompanyInfo } from "@backend/lib/empresa/repository";
import { resolveNextStepForContract } from "@backend/lib/propostas/initial-charge-invoice";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { token } = await params;
  const contract = await getContractByShareToken(token);
  if (!contract) return { title: "Contrato não encontrado" };

  return {
    title: `Contrato | ${contract.title}`,
    description: "Contrato de prestação de serviços da LeadForge Digital.",
    robots: { index: false, follow: false },
  };
}

export default async function PublicContractPage({ params }: Params) {
  const { token } = await params;
  let contract = await getContractByShareToken(token);
  if (!contract) notFound();

  if (contract.status === "DRAFT") {
    const sent = await markSentByShareToken(token);
    if (sent) contract = sent;
  }

  const company = await getCompanyInfo();
  // Já assinado: no refresh/retorno pelo e-mail, mostra o CTA de pagamento.
  const initialNext =
    contract.status === "SIGNED"
      ? await resolveNextStepForContract(contract).catch(() => null)
      : null;

  return (
    <main className="min-h-screen bg-slate-100 px-3 py-5 sm:px-6 sm:py-8 print:bg-white print:p-0">
      <div className="print-hide mx-auto mb-5 max-w-[860px] text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
          LeadForge Digital
        </p>
        <p className="mt-1 text-sm text-slate-600">
          Contrato de prestação de serviços
        </p>
      </div>
      <ContractSignature
        contract={contract}
        company={company}
        token={token}
        initialNext={initialNext}
      />
    </main>
  );
}
