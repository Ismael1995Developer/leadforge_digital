import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { ContractDetail } from "@frontend/components/panel/comercial/ContractDetail";
import {
  getContract,
  ensureContractShareToken,
} from "@backend/lib/contratos/repository";
import { PanelPage } from "@frontend/components/panel/PanelPage";

export const dynamic = "force-dynamic";

export default async function ContractDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const contract = await getContract(id);

  if (!contract) {
    return (
      <PanelPage>
        <Link
          href="/dashboard/comercial"
          className="mb-4 inline-flex items-center gap-2 text-sm text-navy-100/60 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Voltar
        </Link>
        <p className="text-navy-100/50">Contrato não encontrado.</p>
      </PanelPage>
    );
  }

  const shareableContract = await ensureContractShareToken(contract.id);

  return <ContractDetail contract={shareableContract} />;
}
