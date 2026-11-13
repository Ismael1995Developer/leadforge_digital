import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { FlowContratar } from "@frontend/components/flow/FlowContratar";
import { SaldoIaCliente } from "@frontend/components/flow/SaldoIaCliente";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Plano, extras e serviços — LeadForge",
  robots: { index: false, follow: false },
};

const PRODUCTS = {
  erp_juridico: "Legispro",
  leadforge_flow: "LeadForge Flow",
} as const;
type ProductKey = keyof typeof PRODUCTS;

/**
 * Área do titular por produto (Feature-029.5): plano, recursos extras e
 * serviços. O Legispro abre esta página pelo cartão "Plano, extras e
 * serviços"; a cobrança é sempre da LeadForge. Organização, valor e direito
 * vêm do servidor (as mesmas rotas de `/api/saas/assinaturas`).
 */
export default async function ContaPlanoPage({
  searchParams,
}: {
  searchParams: Promise<{ produto?: string | string[] }>;
}) {
  const { produto } = await searchParams;
  const product: ProductKey =
    produto === "erp_juridico" ? "erp_juridico" : "leadforge_flow";
  const session = await auth();
  if (!session?.user?.id) {
    redirect(
      `/login?next=${encodeURIComponent(`/conta/plano?produto=${product}`)}`,
    );
  }
  return (
    <main className="mx-auto max-w-4xl space-y-4 px-4 py-10">
      <h1 className="text-2xl font-semibold">
        Plano, extras e serviços — {PRODUCTS[product]}
      </h1>
      <FlowContratar product={product} />
      <SaldoIaCliente productKey={product} />
    </main>
  );
}
