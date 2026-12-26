import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { publicSignupEnabled } from "@backend/lib/saas-signup/access";
import {
  parseSignupPlanChoice,
  publicPlanCode,
} from "@backend/lib/saas-signup/destination";
import { loadCheckoutState } from "@backend/lib/saas-checkout/state";
import { CheckoutLegispro } from "@frontend/components/checkout/CheckoutLegispro";
import {
  TesteLegispro,
  type TesteFase,
} from "@frontend/components/checkout/TesteLegispro";
import { LegisproFunnelPixel } from "@frontend/components/checkout/LegisproFunnelPixel";
import { MASTER_MESSAGE } from "@frontend/components/checkout/checkout-messages";
import { AGREEMENT_COOKIE } from "@backend/lib/saas-agreements/cookie";
import { loadTrialAgreement } from "@backend/lib/saas-agreements/trial-view";
import { publicSocialProviders } from "@backend/lib/auth/social/providers";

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
    intencao?: string | string[];
  }>;
}) {
  const { plano, ciclo, intencao } = await searchParams;
  if (intencao === "teste") return <TestePage />;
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
              registration={
                state.kind === "anon" ? undefined : state.registration
              }
              plansUrl={PLANS_URL}
            />
          </>
        )}
      </div>
    </main>
  );
}

/**
 * Feature-074.3: tela do teste grátis (`/checkout?intencao=teste`). A fase
 * sai do estado do SERVIDOR (rascunho e concessão), nunca da URL: a URL só
 * escolhe a tela.
 */
async function TestePage() {
  // Feature-076.7: só os provedores ligados viram botão.
  const socialProviders = publicSocialProviders(process.env);
  const session = await auth();
  const state = await loadCheckoutState(session?.user?.id ?? null);
  if (state.kind === "subscriber") {
    redirect("/conta/plano?produto=erp_juridico");
  }
  if (state.kind === "anon" && !publicSignupEnabled()) {
    redirect(`/login?next=${encodeURIComponent("/checkout?intencao=teste")}`);
  }

  let initial: TesteFase | null = null;
  let notice: string | null = null;
  if (state.kind === "anon") initial = "conta";
  else if (state.kind === "needs_org" || state.kind === "ready") {
    if (state.intent === "trial") {
      initial = state.kind === "needs_org" ? "preparando" : "pronto";
    } else {
      // Conta que já começou uma contratação (ou nasceu antes do teste
      // enxuto): o teste é uma vez por pessoa e produto, no cadastro novo.
      notice =
        "Esta conta já está numa contratação do LegisPro. Para continuar, escolha um plano.";
    }
  }

  const { convenio, notice: convenioNotice } =
    initial === "conta" || initial === "preparando"
      ? await loadTrialAgreement([
          (await cookies()).get(AGREEMENT_COOKIE)?.value,
          state.kind === "needs_org" ? state.agreementCode : null,
        ])
      : { convenio: null, notice: null };
  if (initial === "preparando" && convenio) initial = "convenio";

  return (
    <main className="min-h-screen bg-zinc-50">
      <div className="mx-auto max-w-5xl px-4 py-8 sm:py-12">
        <header className="mx-auto mb-6 max-w-xl">
          <p className="text-xs font-semibold uppercase tracking-wide text-navy-600">
            LegisPro
          </p>
          <h1 className="text-2xl font-semibold text-zinc-900">
            Testar grátis
          </h1>
          <p className="mt-1 text-sm text-zinc-600">
            {socialProviders.some((p) => p.key === "google")
              ? "Com o Google ou com e-mail e senha."
              : "Só e-mail e senha."}{" "}
            Sem cartão, sem plano e sem cobrança.
          </p>
        </header>
        {state.kind === "master" ? (
          <div
            role="alert"
            className="mx-auto max-w-xl rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            {MASTER_MESSAGE}
          </div>
        ) : notice || !initial ? (
          <div
            role="status"
            className="mx-auto max-w-xl space-y-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900"
          >
            <p>{notice ?? "Não foi possível abrir o teste agora."}</p>
            <a href={PLANS_URL} className="font-medium underline">
              Ver planos
            </a>
          </div>
        ) : (
          <TesteLegispro
            initial={initial}
            email={state.kind === "anon" ? undefined : state.email}
            endsAt={state.kind === "ready" ? (state.trialEndsAt ?? null) : null}
            socialProviders={socialProviders}
            convenio={convenio}
            convenioNotice={convenioNotice}
          />
        )}
      </div>
    </main>
  );
}
