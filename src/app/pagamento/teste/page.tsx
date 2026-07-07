import type { Metadata } from "next";
import { CheckoutTeste } from "./CheckoutTeste";

// Página de teste do gateway — fora do índice de busca.
export const metadata: Metadata = {
  title: "Teste de pagamento",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default function PagamentoTestePage() {
  return (
    <main className="min-h-screen bg-navy-950 py-12 text-white">
      <div className="mx-auto max-w-lg px-4">
        <h1 className="mb-1 text-2xl font-bold">Teste de pagamento</h1>
        <p className="mb-6 text-sm text-navy-100/60">
          Item de exemplo — validação do gateway Mercado Pago (Checkout
          Transparente). Use os cartões de teste do Mercado Pago.
        </p>
        <CheckoutTeste />
      </div>
    </main>
  );
}
