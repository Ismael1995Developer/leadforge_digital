import type { RenewalTerms } from "@backend/lib/saas-billing/renewal-terms";

const day = (iso: string) =>
  new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "long",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(iso));

/**
 * "Como funciona a renovação" (Feature-048.3). Antes do botão de pagar. Datas e
 * regras vêm prontas do servidor (`buildRenewalTerms`): a tela só desenha, para
 * não haver um número escrito à mão que diverge da régua real.
 */
export function RenewalTermsBox({ terms }: { terms: RenewalTerms }) {
  const yearly = terms.billingCycle === "yearly";
  return (
    <section
      aria-labelledby="renovacao-titulo"
      className="space-y-2 rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-sm text-zinc-700"
    >
      <h3 id="renovacao-titulo" className="font-semibold text-zinc-900">
        Como funciona a renovação
      </h3>
      <ul className="list-disc space-y-1 pl-5">
        <li>
          Primeira cobrança: <strong>{day(terms.firstChargeAt)}</strong>. O
          período pago ({yearly ? "um ano" : "um mês"}) vai até{" "}
          <strong>{day(terms.periodEndsAt)}</strong>.
        </li>
        <li>
          A cobrança da renovação é gerada {terms.renewalLeadDays} dias antes do
          fim do período, em <strong>{day(terms.renewalChargeAt)}</strong>. No
          cartão, a renovação é feita por {terms.card}.
        </li>
        <li>{terms.pixAndDebit}</li>
        <li>{terms.cancel}</li>
        <li>{terms.refund.text}</li>
        <li>{terms.nonPayment.text}</li>
      </ul>
    </section>
  );
}
