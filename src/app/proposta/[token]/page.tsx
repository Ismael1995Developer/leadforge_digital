import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProposalResponse } from "@/components/public/propostas/ProposalResponse";
import { getProposalByShareToken } from "@/lib/propostas/repository";
import { getCompanyInfo } from "@/lib/empresa/repository";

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
  const proposal = await getProposalByShareToken(token);
  if (!proposal) notFound();
  const company = await getCompanyInfo();

  return (
    <main className="min-h-screen bg-slate-100 px-3 py-5 sm:px-6 sm:py-8 print:bg-white print:p-0">
      <div className="print-hide mx-auto mb-5 max-w-[1120px] text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
          LeadForge Digital
        </p>
        <p className="mt-1 text-sm text-slate-600">
          Proposta comercial digital
        </p>
      </div>
      <ProposalResponse proposal={proposal} company={company} token={token} />
    </main>
  );
}
