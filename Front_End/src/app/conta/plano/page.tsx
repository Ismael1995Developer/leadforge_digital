import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import {
  parseSignupPlanChoice,
  publicPlanCode,
} from "@backend/lib/saas-signup/destination";
import { loadCheckoutState } from "@backend/lib/saas-checkout/state";
import { AbrirLegispro } from "@frontend/components/flow/AbrirLegispro";
import { FidelidadeCliente } from "@frontend/components/flow/FidelidadeCliente";
import { FlowContratar } from "@frontend/components/flow/FlowContratar";
import { PagamentosRecibos } from "@frontend/components/flow/PagamentosRecibos";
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
  searchParams: Promise<{
    produto?: string | string[];
    plano?: string | string[];
    ciclo?: string | string[];
    aviso?: string | string[];
  }>;
}) {
  const { produto, plano, ciclo, aviso } = await searchParams;
  const product: ProductKey =
    produto === "erp_juridico" ? "erp_juridico" : "leadforge_flow";
  const session = await auth();
  // Plano e ciclo vindos do site: lista fechada, o resto é ignorado.
  const choice = parseSignupPlanChoice(
    typeof plano === "string" && typeof ciclo === "string"
      ? `${plano}.${ciclo}`
      : null,
  );
  if (!session?.user?.id) {
    const back = new URLSearchParams({ produto: product });
    if (choice) {
      back.set("plano", publicPlanCode(choice.plano));
      back.set("ciclo", choice.ciclo);
    }
    redirect(`/login?next=${encodeURIComponent(`/conta/plano?${back}`)}`);
  }
  // Feature-036: com plano escolhido e ainda sem o LegisPro pago, a primeira
  // compra é no checkout único (que devolve o assinante para cá, sem o plano).
  if (product === "erp_juridico" && choice) {
    const state = await loadCheckoutState(session.user.id);
    if (state.kind === "ready" || state.kind === "needs_org") {
      redirect(
        `/checkout?produto=erp_juridico&plano=${publicPlanCode(choice.plano)}&ciclo=${choice.ciclo}`,
      );
    }
  }
  return (
    <main className="mx-auto max-w-4xl space-y-4 px-4 py-10">
      <h1 className="text-2xl font-semibold">
        Plano, extras e serviços — {PRODUCTS[product]}
      </h1>
      {product === "erp_juridico" ? (
        <AbrirLegispro aviso={aviso === "legispro"} />
      ) : null}
      <FlowContratar
        product={product}
        initialPackage={choice?.plano}
        initialCycle={choice?.ciclo}
      />
      <PagamentosRecibos product={product} />
      <FidelidadeCliente product={product} />
      <SaldoIaCliente productKey={product} />
    </main>
  );
}
