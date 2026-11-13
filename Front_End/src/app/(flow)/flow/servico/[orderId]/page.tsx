import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { auth } from "@/auth";
import { CheckoutAvulso } from "@frontend/components/pagamentos/CheckoutAvulso";
import { getServiceCheckoutView } from "@backend/lib/saas-billing/service-orders";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pagamento do serviço — LeadForge Flow",
  robots: { index: false, follow: false },
};

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

/**
 * Pagamento à vista de um serviço contratado (Feature-029.4). Só abre pedido
 * ABERTO da organização de quem está logado; o valor cobrado é o do pedido,
 * resolvido de novo no servidor pelo portão do checkout.
 */
export default async function ServicoPagamentoPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login?produto=flow");
  const { orderId } = await params;
  const view = await getServiceCheckoutView(session.user.id, orderId).catch(
    () => null,
  );
  if (!view) notFound();

  return (
    <section className="mx-auto max-w-lg space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">{view.label}</h1>
        <p className="text-sm text-muted-foreground">
          Pagamento único de {brl.format(view.amount)}, por Pix ou cartão.
        </p>
      </div>
      <CheckoutAvulso
        amount={view.amount}
        description={view.description}
        reference={view.reference}
        space="marketing"
        payerEmail={view.payerEmail}
        payerName={view.payerName}
        approvedText="Pagamento recebido! Nossa equipe já foi avisada e vai entrar em contato para agendar o serviço."
      />
    </section>
  );
}
