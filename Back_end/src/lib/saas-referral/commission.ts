/**
 * Cálculo da comissão de afiliado por mensalidade paga (Feature-047). Puro e
 * sem banco: a regra de dinheiro fica testável e é a mesma para a primeira
 * cobrança e para as seguintes.
 *
 * Decisões do dono (2026-11-18):
 * - campanha por afiliado: percentual OU valor fixo POR MENSALIDADE;
 * - por N mensalidades (1, 3, 12, qualquer número) ou enquanto for cliente
 *   (`months = null`);
 * - plano anual comissiona pelo EQUIVALENTE MENSAL × meses (o afiliado ganha o
 *   mesmo, seja qual for o ciclo que o cliente escolheu).
 */

export type CommissionType = "PERCENT" | "FIXED";

export interface AffiliateCampaign {
  type: CommissionType;
  /** Pontos-base (100 = 1%) — vale em PERCENT. */
  bps: number | null;
  /** Centavos por mensalidade — vale em FIXED. */
  fixedCents: number | null;
  /** Quantas mensalidades comissionar; null = enquanto for cliente. */
  months: number | null;
}

export type BillingCycle = "monthly" | "yearly";

/** Meses que uma cobrança cobre. */
export function monthsCoveredBy(cycle: BillingCycle): number {
  return cycle === "yearly" ? 12 : 1;
}

export interface CommissionQuote {
  /** Comissão em centavos (0 = nada a gravar). */
  amountCents: number;
  /** Meses comissionados nesta cobrança. */
  monthsCommissioned: number;
  /** Mensalidade (1, 2, …) em que esta cobrança começa a contar. */
  installmentFrom: number;
}

const NONE = (from: number): CommissionQuote => ({
  amountCents: 0,
  monthsCommissioned: 0,
  installmentFrom: from,
});

/**
 * Comissão de UMA cobrança paga.
 *
 * @param monthsAlreadyCommissioned mensalidades já comissionadas deste mesmo
 *   vínculo (soma de `monthsCovered` das comissões anteriores).
 */
export function quoteCommission(input: {
  campaign: AffiliateCampaign;
  chargeAmountCents: number;
  cycle: BillingCycle;
  monthsAlreadyCommissioned: number;
}): CommissionQuote {
  const { campaign, chargeAmountCents, cycle } = input;
  const already = Math.max(0, Math.floor(input.monthsAlreadyCommissioned));
  const from = already + 1;
  if (!Number.isInteger(chargeAmountCents) || chargeAmountCents <= 0) {
    return NONE(from);
  }
  const covered = monthsCoveredBy(cycle);
  const remaining =
    campaign.months === null ? covered : Math.max(0, campaign.months - already);
  const months = Math.min(covered, remaining);
  if (months <= 0) return NONE(from);

  let amountCents = 0;
  if (campaign.type === "PERCENT") {
    const bps = campaign.bps ?? 0;
    if (!Number.isInteger(bps) || bps <= 0) return NONE(from);
    // Equivalente mensal × meses × percentual, arredondado uma vez no fim.
    amountCents = Math.round(
      (chargeAmountCents / covered) * months * (bps / 10_000),
    );
  } else {
    const fixed = campaign.fixedCents ?? 0;
    if (!Number.isInteger(fixed) || fixed <= 0) return NONE(from);
    amountCents = fixed * months;
  }
  if (amountCents <= 0) return NONE(from);
  return { amountCents, monthsCommissioned: months, installmentFrom: from };
}

/**
 * Campanha efetiva de um código de afiliado. A campanha DO AFILIADO vale; o
 * percentual do programa é só o padrão quando o afiliado não tem percentual
 * (Feature-047 corrige a precedência: antes o do programa passava por cima).
 */
export function campaignOf(
  code: {
    commissionType: CommissionType;
    commissionBps: number | null;
    commissionFixedCents: number | null;
    commissionMonths: number | null;
  },
  programDefaultBps: number | null,
): AffiliateCampaign {
  return {
    type: code.commissionType,
    bps: code.commissionBps ?? programDefaultBps,
    fixedCents: code.commissionFixedCents,
    months: code.commissionMonths,
  };
}

/** A campanha em palavras, para a tela ("10% por 3 mensalidades"). */
export function describeCampaign(c: AffiliateCampaign): string {
  const valor =
    c.type === "PERCENT"
      ? `${((c.bps ?? 0) / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`
      : `R$ ${((c.fixedCents ?? 0) / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const prazo =
    c.months === null
      ? "enquanto for cliente"
      : c.months === 1
        ? "na 1ª mensalidade"
        : `por ${c.months} mensalidades`;
  return `${valor} ${prazo}`;
}
