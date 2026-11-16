/**
 * Formatação compartilhada dos textos de cobrança SaaS: e-mails ao titular
 * (`mail.ts`) e avisos à equipe (`saas-notifications`, Feature-035). Módulo
 * sem dependências para não criar ciclo entre os dois.
 */

/** Centavos em reais ("R$ 59,90"). */
export const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Nome comercial do produto. */
export function billingBrand(productKey: string): string {
  return productKey === "erp_juridico" ? "LegisPro" : "LeadForge Flow";
}
