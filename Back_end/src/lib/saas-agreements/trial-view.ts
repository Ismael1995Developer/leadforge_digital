/**
 * Convênio na tela do teste grátis (Feature-078). O código vem do cookie do
 * link ou, sem ele, do rascunho (quem confirmou o e-mail em outro aparelho).
 * O que não muda o teste vira só um aviso: a pessoa segue com o teste padrão.
 */

import { prisma } from "../prisma";
import { loadAgreementOffer, type AgreementOffer } from "./join";
import { normalizeAgreementCode } from "./validation";

export interface TrialAgreementView {
  convenio: AgreementOffer | null;
  notice: string | null;
}

export async function loadTrialAgreement(
  /** Em ordem de preferência; vale o primeiro com formato de código. */
  rawCodes: readonly unknown[],
  now: Date = new Date(),
): Promise<TrialAgreementView> {
  const code = rawCodes.map(normalizeAgreementCode).find((c) => c !== null);
  if (!code) return { convenio: null, notice: null };
  const offer = await loadAgreementOffer(prisma, code, "erp_juridico", now);
  if (!offer) {
    return {
      convenio: null,
      notice: `Não encontramos o convênio ${code}. Confira o código ou siga com o teste padrão.`,
    };
  }
  if (offer.unavailable) {
    return {
      convenio: null,
      notice: `${offer.unavailable} Você pode seguir com o teste padrão.`,
    };
  }
  if (!offer.trialDays) {
    return {
      convenio: null,
      notice: `O convênio ${offer.partnerName} dá desconto na assinatura. O teste grátis é o padrão: use o código ${offer.code} no campo de cupom quando for assinar.`,
    };
  }
  return { convenio: offer, notice: null };
}
