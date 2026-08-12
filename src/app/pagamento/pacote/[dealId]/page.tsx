import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDealCheckoutView } from "@/lib/sitePackages/checkout";
import { PacoteCheckout } from "./PacoteCheckout";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ dealId: string }> };

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Pagamento — LeadForge Digital",
    robots: { index: false, follow: false },
  };
}

export default async function PacoteCheckoutPage({ params }: Params) {
  const { dealId } = await params;
  const view = await getDealCheckoutView(dealId);
  if (!view) notFound();

  return (
    <main className="min-h-screen bg-navy-950 py-12 text-white">
      <div className="mx-auto max-w-lg px-4">
        <h1 className="mb-1 text-2xl font-bold">{view.packageName}</h1>
        <p className="mb-6 text-sm text-navy-100/60">
          Finalize o pagamento para ativar seu pacote —{" "}
          {brl.format(view.amount)}
        </p>
        <PacoteCheckout view={view} />
      </div>
    </main>
  );
}
