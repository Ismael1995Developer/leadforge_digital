import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { publicSignupEnabled } from "@backend/lib/saas-signup/access";
import {
  parseSignupPlanChoice,
  publicPlanCode,
} from "@backend/lib/saas-signup/destination";
import { loadCheckoutState } from "@backend/lib/saas-checkout/state";
import { CheckoutLegispro } from "@frontend/components/checkout/CheckoutLegispro";
import { LegisproFunnelPixel } from "@frontend/components/checkout/LegisproFunnelPixel";
import { MASTER_MESSAGE } from "@frontend/components/checkout/checkout-messages";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Assinar o LegisPro — LeadForge",
  robots: { index: false, follow: false },
};

/** Onde a pessoa troca de plano (a landing de preços do LegisPro). */
const PLANS_URL = "https://legispro.leadforgedigital.com.br/#planos";

/**
 * Checkout único do LegisPro (Feature-036). Plano e ciclo vêm da landing (via
 * `/assinar`) ou, se a pessoa confirmou o e-mail em outro aparelho, do
 * rascunho do cadastro; só PRÉ-SELECIONAM — o valor é sempre a cotação do
 * servidor. Quem já é assinante vai para a área do assinante (/conta/plano).
 */
export default async function CheckoutPage({
  searchParams,
}: {
  searchParams: Promise<{
    plano?: string | string[];
    ciclo?: string | string[];
  }>;
}) {
  const { plano, ciclo } = await searchParams;
  const fromUrl = parseSignupPlanChoice(
    typeof plano === "string" && typeof ciclo === "string"
      ? `${plano}.${ciclo}`
      : null,
  );
  const session = await auth();
  const state = await loadCheckoutState(session?.user?.id ?? null);

  if (state.kind === "subscriber") {
    redirect("/conta/plano?produto=erp_juridico");
  }
  if (state.kind === "anon" && !publicSignupEnabled()) {
    const back = new URLSearchParams({ produto: "erp_juridico" });
    if (fromUrl) {
      back.set("plano", publicPlanCode(fromUrl.plano));
      back.set("ciclo", fromUrl.ciclo);
    }
    redirect(`/login?next=${encodeURIComponent(`/checkout?${back}`)}`);
  }

  // Bug-044: sem plano válido não há contratação. Nunca cai em Basic mensal.
  const plan =
    fromUrl ??
    (state.kind === "ready" || state.kind === "needs_org"
      ? state.draftPlan
      : null);

  return (
    <main className="min-h-screen bg-zinc-50">
      <div className="mx-auto max-w-5xl px-4 py-8 sm:py-12">
        <header className="mb-6">
          <p className="text-xs font-semibold uppercase tracking-wide text-navy-600">
            LegisPro
          </p>
          <h1 className="text-2xl font-semibold text-zinc-900">
            Assinar o LegisPro
          </h1>
        </header>
        {state.kind === "master" ? (
          <div
            role="alert"
            className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            {MASTER_MESSAGE}{" "}
            <a href="/dashboard/saas" className="font-medium underline">
              Abrir a Gestão SaaS
            </a>
          </div>
        ) : !plan ? (
          <div
            role="alert"
            className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            O plano escolhido não foi reconhecido. Nenhuma cobrança foi criada.{" "}
            <a href={PLANS_URL} className="font-medium underline">
              Escolher o plano
            </a>
          </div>
        ) : (
          <>
            <LegisproFunnelPixel plan={plan} />
            <CheckoutLegispro
              initial={state.kind}
              plan={plan}
              email={state.kind === "anon" ? undefined : state.email}
              organizationName={
                state.kind === "anon" ? undefined : state.organizationName
              }
              contact={state.kind === "anon" ? undefined : state.contact}
              plansUrl={PLANS_URL}
            />
          </>
        )}
      </div>
    </main>
  );
}
