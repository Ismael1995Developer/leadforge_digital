"use client";

import { CheckoutAvulso } from "@frontend/components/pagamentos/CheckoutAvulso";
import type { SitePackagePurchaseView } from "@backend/lib/sitePackages/checkout";

/** Reconstrói a mesma reference que o backend usa
 *  (`sitepkgcheckout:<clientId>:<sitePackageId>`) — ver
 *  Back_end/src/lib/sitePackages/checkout.ts (não importado aqui pra não levar Prisma
 *  pro bundle do cliente). */
function sitePackageCheckoutReference(
  clientId: string,
  sitePackageId: string,
): string {
  return `sitepkgcheckout:${clientId}:${sitePackageId}`;
}

export function PacoteCheckout({ view }: { view: SitePackagePurchaseView }) {
  return (
    <CheckoutAvulso
      amount={view.amount}
      description={view.description}
      reference={sitePackageCheckoutReference(
        view.clientId,
        view.sitePackageId,
      )}
      space="marketing"
      payerEmail={view.payerEmail}
      payerName={view.payerName}
      approvedText={`Recebemos seu pagamento! Nossa equipe já foi avisada e vai entrar em contato pra ativar o ${view.packageName}.`}
    />
  );
}
