/**
 * Forma de pagamento da assinatura SaaS (Feature-033.A2). Módulo PURO (a tela
 * também importa a lista). Boleto NÃO existe: o cliente escolhe entre cartão de
 * crédito (recorrente), cartão de débito e Pix.
 *
 * - `credit_card`: assinatura recorrente (`/preapproval`), o Mercado Pago debita
 *   a cada período.
 * - `pix` e `debit_card`: cobrança AVULSA por período; cada `SaasCharge` aberta
 *   gera o seu pagamento, e a renovação avisa o cliente por e-mail.
 * - O débito fica atrás de `SAAS_PAYMENT_DEBIT_ENABLED` (padrão desligado): só
 *   liga depois de homologado no sandbox.
 */

export const SAAS_PAYMENT_METHODS = [
  "credit_card",
  "debit_card",
  "pix",
] as const;
export type SaasPaymentMethodCode = (typeof SAAS_PAYMENT_METHODS)[number];

export const SAAS_PAYMENT_METHOD_LABEL: Record<SaasPaymentMethodCode, string> =
  {
    credit_card: "Cartão de crédito (recorrente)",
    debit_card: "Cartão de débito",
    pix: "Pix",
  };

type Env = Readonly<Record<string, string | undefined>>;

export function isPaymentMethod(
  value: unknown,
): value is SaasPaymentMethodCode {
  return (
    typeof value === "string" &&
    (SAAS_PAYMENT_METHODS as readonly string[]).includes(value)
  );
}

export function debitEnabled(env: Env = process.env): boolean {
  const value = env.SAAS_PAYMENT_DEBIT_ENABLED?.trim().toLowerCase();
  return value === "1" || value === "true";
}

/** Formas que o titular pode escolher agora (a tela só mostra estas). */
export function allowedPaymentMethods(
  env: Env = process.env,
): SaasPaymentMethodCode[] {
  return SAAS_PAYMENT_METHODS.filter(
    (method) => method !== "debit_card" || debitEnabled(env),
  );
}

/**
 * Referência da tentativa avulsa (volta como `external_reference` em todo
 * evento do provedor). `lfp_` = Pix, `lfd_` = débito; 36 hex da chave de
 * idempotência (cabe nos 64 caracteres do Mercado Pago). O prefixo diz à
 * leitura se uma recusa é final (Pix) ou se o cliente ainda pode tentar de
 * novo no mesmo link (débito).
 */
export function attemptReferenceFor(
  idempotencyKey: string,
  method: "pix" | "debit_card",
): string {
  const hex = idempotencyKey
    .replace(/[^0-9a-f]/gi, "")
    .slice(0, 36)
    .toLowerCase();
  return `${method === "pix" ? "lfp" : "lfd"}_${hex}`;
}

/** Pix e débito são cobrança avulsa; só o crédito é recorrente no provedor. */
export function isOneOffMethod(
  method: SaasPaymentMethodCode,
): method is "debit_card" | "pix" {
  return method !== "credit_card";
}
