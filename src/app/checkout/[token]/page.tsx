import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadCheckoutSession } from "@backend/lib/checkout/session";
import { CheckoutStart } from "./CheckoutStart";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const PERIOD_LABEL = {
  MONTHLY: "por mês",
  YEARLY: "por ano",
  ONE_TIME: "pagamento único",
} as const;

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Contratar — LeadForge Digital",
    robots: { index: false, follow: false },
    // O token está na URL: nunca vaza por Referer para terceiros.
    referrer: "no-referrer",
  };
}

export default async function CheckoutPage({ params }: Params) {
  const { token } = await params;
  const view = await loadCheckoutSession(token);
  if (!view) notFound();

  return (
    <main className="min-h-screen bg-navy-950 py-12 text-white">
      <div className="mx-auto max-w-lg px-4">
        <h1 className="mb-1 text-2xl font-bold">{view.packageName}</h1>
        <p className="mb-6 text-sm text-navy-100/60">
          {brl.format(view.amount)} {PERIOD_LABEL[view.pricePeriod]}
        </p>
        {view.alreadyActive ? (
          <p className="rounded-xl border border-emerald-400/20 bg-emerald-500/10 p-4 text-sm text-emerald-200">
            Seu plano já está ativo. Obrigado!
          </p>
        ) : (
          <CheckoutStart
            token={token}
            payerName={view.payerName}
            amountLabel={brl.format(view.amount)}
          />
        )}
      </div>
    </main>
  );
}
