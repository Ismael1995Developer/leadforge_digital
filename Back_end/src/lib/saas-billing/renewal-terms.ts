/**
 * "Como funciona a renovação" mostrado antes do botão de pagar (Feature-048.3,
 * regras 12a e 12b). Tudo é calculado AQUI, no servidor, a partir da régua e
 * da janela de reembolso que já valem: a tela só desenha. O texto tem versão
 * (`SAAS_RENEWAL_TERMS_VERSION`) e entra na versão dos termos que o hash da
 * cotação e o consentimento já gravam: mudou o texto, o aceite antigo não vale
 * para a cotação nova.
 *
 * Datas em dia comercial (America/Sao_Paulo): a primeira cobrança é hoje; o
 * período vai até o mesmo dia do mês seguinte (ou do ano seguinte); a cobrança
 * de renovação nasce `renewalLeadDays` antes do fim do período.
 */

import {
  addCivilDays,
  addCivilMonths,
  commercialDate,
  commercialMidnight,
} from "./calendar";
import {
  DEFAULT_BILLING_POLICY,
  WITHDRAWAL_WINDOW_DAYS,
  type BillingPolicy,
} from "./policy";
import type { SubscribeInput } from "./validation";

/** Sobe quando QUALQUER frase do quadro abaixo muda de sentido. */
export const SAAS_RENEWAL_TERMS_VERSION = "renovacao-2026-12";

/** Dias de aviso por e-mail antes do vencimento de Pix/débito (033 §11.1). */
export const RENEWAL_REMINDER_DAYS = 5;

export interface RenewalTerms {
  version: string;
  billingCycle: SubscribeInput["billingCycle"];
  /** Dia da primeira cobrança (hoje, dia comercial). */
  firstChargeAt: string;
  /** Fim do período pago: quando a renovação passa a valer. */
  periodEndsAt: string;
  /** Dia em que a cobrança da renovação é gerada. */
  renewalChargeAt: string;
  renewalLeadDays: number;
  reminderDays: number;
  /** Cartão renova sozinho; Pix e débito pedem pagamento pelo link. */
  card: "débito automático pela assinatura do cartão";
  pixAndDebit: string;
  cancel: string;
  refund: {
    windowDays: number;
    /** Sempre falso: depois da janela não há devolução proporcional. */
    proportionalAfterWindow: false;
    text: string;
  };
  nonPayment: {
    readOnlyFromDay: number;
    suspendedFromDay: number;
    text: string;
  };
}

function iso(date: { year: number; month: number; day: number }): string {
  return commercialMidnight(date).toISOString();
}

export function buildRenewalTerms(
  billingCycle: SubscribeInput["billingCycle"],
  now: Date,
  policy: BillingPolicy = DEFAULT_BILLING_POLICY,
): RenewalTerms {
  const start = commercialDate(now);
  const end = addCivilMonths(start, billingCycle === "yearly" ? 12 : 1);
  const renewal = addCivilDays(end, -policy.renewalLeadDays);
  return {
    version: SAAS_RENEWAL_TERMS_VERSION,
    billingCycle,
    firstChargeAt: iso(start),
    periodEndsAt: iso(end),
    renewalChargeAt: iso(renewal),
    renewalLeadDays: policy.renewalLeadDays,
    reminderDays: RENEWAL_REMINDER_DAYS,
    card: "débito automático pela assinatura do cartão",
    pixAndDebit: `Com Pix ou débito, enviamos um e-mail ${RENEWAL_REMINDER_DAYS} dias antes e no dia do vencimento, com o link para pagar. A cobrança da renovação é gerada ${policy.renewalLeadDays} dias antes do fim do período.`,
    cancel:
      "Você pode cancelar quando quiser. O uso continua até o fim do período já pago e não há nova cobrança.",
    refund: {
      windowDays: WITHDRAWAL_WINDOW_DAYS,
      proportionalAfterWindow: false,
      text: `Reembolso integral só nos ${WITHDRAWAL_WINDOW_DAYS} primeiros dias do primeiro pagamento. Depois disso, cancelar não devolve valor proporcional, nem no plano anual.`,
    },
    nonPayment: {
      readOnlyFromDay: policy.readOnlyFromDay,
      suspendedFromDay: policy.suspendedFromDay,
      text: `Se a renovação não for paga, o acesso fica só para leitura no ${policy.readOnlyFromDay}º dia após o vencimento e é suspenso no ${policy.suspendedFromDay}º dia.`,
    },
  };
}
