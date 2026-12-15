import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import {
  loadUltratechCheckout,
  ULTRATECH_RETURN_URL,
} from "@backend/lib/intake/ultratech-checkout";
import { ReturnToSiteLink } from "@website/components/public/cobranca/ReturnToSiteLink";
import { UltratechCheckoutStart } from "./UltratechCheckoutStart";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Pagamento — Ultratech Sistemas",
    robots: { index: false, follow: false },
    // O token está na URL: nunca vaza por Referer para terceiros.
    referrer: "no-referrer",
  };
}

/**
 * Checkout do site da Ultratech (pedido de projeto de microgeração ou
 * assinatura de plano). Valor e descrição vêm do servidor; o token assinado é
 * a única credencial. Token inválido, expirado ou de outro pedido → 404.
 */
export default async function UltratechCheckoutPage({ params }: Params) {
  const { token } = await params;
  const view = await loadUltratechCheckout(token);
  if (!view) notFound();

  return (
    <main className="min-h-screen bg-slate-100 px-3 py-8 sm:px-6">
      <div className="mx-auto max-w-lg">
        <div className="mb-5 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
            Ultratech Sistemas
          </p>
          <p className="mt-1 text-sm text-slate-600">
            Energia Solar &amp; Engenharia Elétrica
          </p>
        </div>

        <div className="overflow-hidden rounded-[24px] bg-white shadow-2xl shadow-black/10">
          <div className="bg-[#031a38] p-6 text-white">
            <p className="text-xs font-semibold uppercase tracking-wide text-blue-300">
              {view.payerName ? `Pedido de ${view.payerName}` : "Seu pedido"}
            </p>
            <h1 className="mt-2 text-lg font-bold leading-snug">
              {view.description}
            </h1>
            <p className="mt-4 text-[11px] uppercase tracking-wide text-blue-200/70">
              Valor
            </p>
            <p className="text-3xl font-bold">{brl.format(view.amount)}</p>
          </div>

          <div className="p-6">
            {view.alreadyPaid ? (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-center">
                <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-500" />
                <h2 className="mt-4 text-xl font-bold text-navy-950">
                  Pagamento já confirmado
                </h2>
                <p className="mt-2 text-sm text-slate-600">
                  Este pedido já está pago. Obrigado!
                </p>
                <ReturnToSiteLink
                  returnUrl={ULTRATECH_RETURN_URL}
                  status="aprovado"
                />
              </div>
            ) : (
              <>
                <UltratechCheckoutStart token={token} />
                <ReturnToSiteLink
                  returnUrl={ULTRATECH_RETURN_URL}
                  status="pendente"
                  label="Pagar depois e voltar para a Ultratech"
                />
              </>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
