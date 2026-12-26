/**
 * Abatimentos da cobrança (Feature-038.3): desconto de cupom e crédito de
 * indicação. O valor SEMPRE sai do servidor: o cupom pela regra de
 * `saas-coupons/evaluate`, o crédito pelo saldo travado da carteira. O preço
 * de lista continua o do snapshot; o abatimento entra como linhas NEGATIVAS
 * `discount.<resgate>` e `credit.<lançamento>`, e o gatilho do banco confere
 * cada uma (existência, valor, uma de cada) e o piso.
 *
 * Ordem: desconto primeiro, depois o crédito; os dois param no piso da linha
 * do plano (decisão do dono). Complemento, módulo avulso e proporcional não
 * entram na base. O que sobrar de crédito fica para o ciclo seguinte. A parte
 * pura (`planAdjustments`) é testada sem banco.
 *
 * Feature-078: o desconto do CONVÊNIO usa a mesma linha `discount.<resgate>`.
 * Só um desconto por cobrança: o cupom digitado vale primeiro; sem ele, ou
 * quando ele acaba, entra o do convênio aprovado da organização. O cupom que
 * pertence a um convênio nunca aplica desconto sem adesão aprovada.
 */

import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  evaluateCoupon,
  normalizeCouponCode,
  COUPON_REFUSAL_MESSAGE,
  type CouponRule,
} from "../saas-coupons/evaluate";
import {
  loadAgreementDiscount,
  type AgreementDiscount,
} from "../saas-agreements/discount";
import { loadOrganizationAgreement } from "../saas-agreements/join";
import { applyCreditEntryInTx } from "../saas-credits/wallet";
import { SaasBillingError, type ChargeLine, type PricedCharge } from "./types";

/** Piso por cobrança, em centavos: desconto + crédito nunca passam daqui. */
export const CHARGE_FLOOR_CENTS = 100;

export const DISCOUNT_LINE_PREFIX = "discount.";
export const CREDIT_LINE_PREFIX = "credit.";

export function isAdjustmentLine(code: string): boolean {
  return (
    code.startsWith(DISCOUNT_LINE_PREFIX) || code.startsWith(CREDIT_LINE_PREFIX)
  );
}

export interface AdjustmentPlan {
  discountCents: number;
  creditCents: number;
  totalCents: number;
}

/**
 * PURA. `baseCents` é só a linha do plano. Complementos (`addonCents`) entram
 * inteiros: cupom e crédito de indicação não abatem adicional, módulo avulso
 * nem proporcional. O piso vale para a parte do plano; se ela já é menor que
 * o piso, nada é abatido.
 */
export function planAdjustments(input: {
  baseCents: number;
  addonCents?: number;
  couponDiscountCents: number;
  creditAvailableCents: number;
  floorCents?: number;
}): AdjustmentPlan {
  const floor = input.floorCents ?? CHARGE_FLOOR_CENTS;
  const clamp = (n: number) =>
    Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  const addonCents = clamp(input.addonCents ?? 0);
  const room = Math.max(0, input.baseCents - floor);
  const discountCents = Math.min(clamp(input.couponDiscountCents), room);
  const creditCents = Math.min(
    clamp(input.creditAvailableCents),
    room - discountCents,
  );
  return {
    discountCents,
    creditCents,
    totalCents: input.baseCents - discountCents - creditCents + addonCents,
  };
}

/**
 * Separa a cobrança em linha de plano (abatível) e linhas `addon.*` (preço
 * cheio). Linhas de abatimento já gravadas não entram em nenhuma das duas.
 */
export function splitChargeBase(
  lines: readonly { code: string; amountCents: number }[],
): { planCents: number; addonCents: number } {
  let planCents = 0;
  let addonCents = 0;
  for (const line of lines) {
    if (!Number.isSafeInteger(line.amountCents) || line.amountCents <= 0) {
      continue;
    }
    if (isAdjustmentLine(line.code)) continue;
    if (line.code.startsWith("addon.")) addonCents += line.amountCents;
    else planCents += line.amountCents;
  }
  return { planCents, addonCents };
}

/** Id de cobrança escolhido antes do insert (o lançamento do crédito aponta para ele). */
export function newChargeId(): string {
  return `c${randomBytes(12).toString("hex")}`;
}

export interface AppliedAdjustments {
  priced: PricedCharge;
  discountCents: number;
  creditCents: number;
  redemptionId: string | null;
}

type ReadDb = Prisma.TransactionClient | import("@prisma/client").PrismaClient;

/**
 * Código digitado que pertence a um convênio (Feature-078): o desconto só sai
 * pela adesão aprovada. Sem adesão, pede os dados; em análise, desligada ou
 * encerrada, recusa com o motivo. Nunca ignora em silêncio.
 */
async function assertAgreementCode(
  db: ReadDb,
  input: { code: string; organizationId: string; productKey: string },
): Promise<void> {
  const joined = await loadOrganizationAgreement(
    db,
    input.organizationId,
    input.productKey,
  );
  if (!joined) {
    throw new SaasBillingError(
      "AGREEMENT_DATA_REQUIRED",
      "Este código é de um convênio. Informe os seus dados para continuar.",
    );
  }
  const refuse = (message: string) => {
    throw new SaasBillingError("COUPON_INVALID", message);
  };
  if (joined.code !== input.code) {
    refuse("Esta conta já aderiu a outro convênio.");
  }
  if (joined.state === "pending") {
    refuse(
      "O seu convênio está em análise. O desconto entra na próxima cobrança depois da aprovação.",
    );
  }
  if (joined.state !== "active") {
    refuse("O desconto deste convênio não está ativo para a sua conta.");
  }
}

/** Aprovado, mas sem desconto aqui (plano fora do convênio ou meses gastos). */
function agreementNotApplicable(): SaasBillingError {
  return new SaasBillingError(
    "COUPON_INVALID",
    "O desconto do convênio não vale para este plano ou já foi todo usado.",
  );
}

/**
 * Aplica cupom e crédito a uma cobrança que está para ser criada. Chamar
 * DENTRO da transação da criação, com `chargeId` já escolhido (`newChargeId`).
 *
 * - Cupom informado e ainda não resgatado nesta assinatura: valida (cupom
 *   ativo, pacote/produto, validade, limite sob trava) e registra o resgate.
 *   Cupom inválido RECUSA (o cliente pediu um desconto que não vale): nunca
 *   é ignorado em silêncio.
 * - Resgate existente com ciclos sobrando: aplica de novo (renovação).
 * - Crédito: usa o saldo da carteira do produto, sob trava.
 */
export async function applyChargeAdjustments(
  tx: Prisma.TransactionClient,
  input: {
    subscriptionId: string;
    organizationId: string;
    productKey: string;
    packageCode: string;
    /** Feature-078: a duração do convênio é em meses. */
    billingCycle: string;
    priced: PricedCharge;
    chargeId: string;
    couponCode?: string | null;
    now: Date;
  },
): Promise<AppliedAdjustments> {
  // Cupom e crédito só enxergam a linha do plano. Complemento fica no total.
  const { planCents, addonCents } = splitChargeBase(input.priced.lines);
  if (planCents <= 0 && input.couponCode) {
    throw new SaasBillingError(
      "COUPON_INVALID",
      "Cupom e crédito valem só na assinatura do plano.",
    );
  }
  let couponDiscountCents = 0;
  let redemptionId: string | null = null;

  // Resgate de cupom comum; o do convênio é tratado à parte, abaixo.
  let redemption = await tx.saasCouponRedemption.findFirst({
    where: {
      subscriptionId: input.subscriptionId,
      coupon: { agreement: { is: null } },
    },
    include: { coupon: true },
    orderBy: { createdAt: "asc" },
  });

  let typedAgreement = false;
  if (!redemption && input.couponCode) {
    const code = normalizeCouponCode(input.couponCode);
    const found = await tx.saasCoupon.findFirst({
      where: { code, deletedAt: null },
      select: { id: true, agreement: { select: { id: true } } },
    });
    if (!found) {
      throw new SaasBillingError(
        "COUPON_INVALID",
        COUPON_REFUSAL_MESSAGE.NOT_FOUND,
      );
    }
    if (found.agreement) {
      typedAgreement = true;
      await assertAgreementCode(tx, {
        code,
        organizationId: input.organizationId,
        productKey: input.productKey,
      });
    } else {
      // Trava a linha do cupom: dois resgates ao mesmo tempo não passam do limite.
      await tx.$queryRaw`SELECT id FROM "SaasCoupon" WHERE id = ${found.id} FOR UPDATE`;
      const coupon = await tx.saasCoupon.findUniqueOrThrow({
        where: { id: found.id },
      });
      const verdict = evaluateCoupon(toRule(coupon), {
        now: input.now,
        packageCode: input.packageCode,
        productKey: input.productKey,
        baseAmountCents: planCents,
      });
      if (!verdict.ok) {
        throw new SaasBillingError(
          "COUPON_INVALID",
          COUPON_REFUSAL_MESSAGE[verdict.reason],
        );
      }
      const created = await tx.saasCouponRedemption.create({
        data: {
          couponId: coupon.id,
          subscriptionId: input.subscriptionId,
          organizationId: input.organizationId,
          productKey: input.productKey,
        },
        include: { coupon: true },
      });
      await tx.saasCoupon.update({
        where: { id: coupon.id },
        data: { usageCount: { increment: 1 } },
      });
      redemption = created;
    }
  }

  if (redemption && redemption.cyclesUsed < redemption.coupon.durationCycles) {
    // Nos ciclos seguintes o cupom já foi aceito: validade e limite de usos
    // valem no momento do resgate, não a cada renovação.
    const verdict = evaluateCoupon(
      {
        ...toRule(redemption.coupon),
        validFrom: null,
        validUntil: null,
        usageLimit: null,
      },
      {
        now: input.now,
        packageCode: input.packageCode,
        productKey: input.productKey,
        baseAmountCents: planCents,
      },
    );
    if (verdict.ok) {
      couponDiscountCents = verdict.discountCents;
      redemptionId = redemption.id;
    }
  }

  // Feature-078: sem desconto de cupom nesta cobrança, vale o do convênio.
  let agreement: AgreementDiscount | null = null;
  if (couponDiscountCents === 0 && planCents > 0) {
    agreement = await loadAgreementDiscount(tx, {
      organizationId: input.organizationId,
      productKey: input.productKey,
      packageCode: input.packageCode,
      billingCycle: input.billingCycle,
      baseCents: planCents,
    });
    if (agreement) {
      const key = {
        couponId: agreement.couponId,
        subscriptionId: input.subscriptionId,
      };
      const known = await tx.saasCouponRedemption.findUnique({
        where: { couponId_subscriptionId: key },
        include: { coupon: true },
      });
      redemption =
        known ??
        (await tx.saasCouponRedemption.create({
          data: {
            ...key,
            organizationId: input.organizationId,
            productKey: input.productKey,
          },
          include: { coupon: true },
        }));
      if (!known) {
        await tx.saasCoupon.update({
          where: { id: agreement.couponId },
          data: { usageCount: { increment: 1 } },
        });
      }
      couponDiscountCents = agreement.discountCents;
      redemptionId = redemption.id;
    }
  }
  if (typedAgreement && !agreement) throw agreementNotApplicable();

  // Crédito: lê o saldo com a carteira travada.
  let creditAvailable = 0;
  const wallet = await tx.saasCreditWallet.findUnique({
    where: {
      organizationId_productKey: {
        organizationId: input.organizationId,
        productKey: input.productKey,
      },
    },
    select: { id: true },
  });
  if (wallet) {
    const [locked] = await tx.$queryRaw<{ balanceCents: number }[]>`
      SELECT "balanceCents" FROM "SaasCreditWallet"
      WHERE "id" = ${wallet.id} FOR UPDATE`;
    creditAvailable = locked?.balanceCents ?? 0;
  }

  const plan = planAdjustments({
    baseCents: planCents,
    addonCents,
    couponDiscountCents,
    creditAvailableCents: creditAvailable,
  });

  const lines: ChargeLine[] = [...input.priced.lines];
  if (plan.discountCents > 0 && redemption && redemptionId) {
    await tx.saasCouponRedemption.update({
      where: { id: redemption.id },
      data: { cyclesUsed: { increment: 1 } },
    });
    lines.push({
      code: `${DISCOUNT_LINE_PREFIX}${redemption.id}`,
      description: `${agreement ? "Convênio" : "Cupom"} ${redemption.coupon.code}`,
      amountCents: -plan.discountCents,
    });
  } else {
    redemptionId = null;
  }
  if (plan.creditCents > 0) {
    const entry = await applyCreditEntryInTx(tx, {
      organizationId: input.organizationId,
      productKey: input.productKey,
      kind: "charge_applied",
      amountCents: -plan.creditCents,
      idempotencyKey: `credit-charge:${input.chargeId}`,
      refType: "charge",
      refId: input.chargeId,
      reason: "Crédito aplicado na cobrança",
    });
    lines.push({
      code: `${CREDIT_LINE_PREFIX}${entry.entryId}`,
      description: "Crédito de indicação",
      amountCents: -plan.creditCents,
    });
  }

  return {
    priced: {
      currency: input.priced.currency,
      amountCents: plan.totalCents,
      lines,
    },
    discountCents: plan.discountCents,
    creditCents: plan.creditCents,
    redemptionId,
  };
}

export interface AdjustmentPreview {
  baseCents: number;
  discountCents: number;
  creditCents: number;
  totalCents: number;
  couponCode: string | null;
  /** Feature-078: o desconto acima veio do convênio (código em `couponCode`). */
  fromAgreement: boolean;
  /**
   * Feature-079, só informativo: quantas cobranças terão o desconto (`null` =
   * enquanto durar o convênio) e o valor de tabela depois dele, sem crédito.
   */
  discountCharges: number | null;
  afterDiscountCents: number;
}

/**
 * Prévia SÓ DE LEITURA do que a primeira cobrança vai abater (nada é gravado,
 * nenhum uso de cupom é consumido): o cupom digitado e o saldo de crédito. Cupom
 * que não vale RECUSA com a mensagem para o cliente. O valor real é recalculado
 * na criação da cobrança.
 */
export async function previewChargeAdjustments(
  db: ReadDb,
  input: {
    organizationId: string;
    productKey: string;
    packageCode: string;
    billingCycle: string;
    /** Centavos da linha do plano. Complemento não entra aqui. */
    baseCents: number;
    addonCents?: number;
    couponCode?: string | null;
    now: Date;
  },
): Promise<AdjustmentPreview> {
  let couponDiscountCents = 0;
  let couponCode: string | null = null;
  let discountCharges: number | null = null;
  let typedAgreement = false;
  if (input.couponCode && input.baseCents <= 0) {
    throw new SaasBillingError(
      "COUPON_INVALID",
      "Cupom e crédito valem só na assinatura do plano.",
    );
  }
  if (input.couponCode) {
    const code = normalizeCouponCode(input.couponCode);
    const coupon = await db.saasCoupon.findFirst({
      where: { code, deletedAt: null },
      include: { agreement: { select: { id: true } } },
    });
    if (coupon?.agreement) {
      typedAgreement = true;
      await assertAgreementCode(db, {
        code,
        organizationId: input.organizationId,
        productKey: input.productKey,
      });
    } else {
      const verdict = evaluateCoupon(coupon ? toRule(coupon) : null, {
        now: input.now,
        packageCode: input.packageCode,
        productKey: input.productKey,
        baseAmountCents: input.baseCents,
      });
      if (!verdict.ok) {
        throw new SaasBillingError(
          "COUPON_INVALID",
          COUPON_REFUSAL_MESSAGE[verdict.reason],
        );
      }
      couponDiscountCents = verdict.discountCents;
      couponCode = code;
      discountCharges = coupon!.durationCycles;
    }
  }
  const agreement =
    couponDiscountCents === 0 && input.baseCents > 0
      ? await loadAgreementDiscount(db, input)
      : null;
  if (typedAgreement && !agreement) throw agreementNotApplicable();
  if (agreement) {
    couponDiscountCents = agreement.discountCents;
    couponCode = agreement.code;
    discountCharges = agreement.chargesLeft;
  }
  const wallet = await db.saasCreditWallet.findUnique({
    where: {
      organizationId_productKey: {
        organizationId: input.organizationId,
        productKey: input.productKey,
      },
    },
    select: { balanceCents: true },
  });
  const addonCents =
    Number.isFinite(input.addonCents) && (input.addonCents ?? 0) > 0
      ? Math.floor(input.addonCents!)
      : 0;
  const plan = planAdjustments({
    baseCents: input.baseCents,
    addonCents,
    couponDiscountCents,
    creditAvailableCents: wallet?.balanceCents ?? 0,
  });
  return {
    baseCents: input.baseCents,
    discountCents: plan.discountCents,
    creditCents: plan.creditCents,
    totalCents: plan.totalCents,
    couponCode,
    fromAgreement: agreement !== null,
    discountCharges,
    afterDiscountCents: input.baseCents + addonCents,
  };
}

/**
 * Devolve os abatimentos de cobranças que foram fechadas SEM pagamento
 * (assinatura encerrada, cobrança vencida): o crédito volta à carteira (uma
 * vez, pela chave) e o ciclo do cupom é devolvido. Chamar com os ids que
 * acabaram de sair de `open` (a guarda de estado impede repetir).
 */
export async function restoreChargeAdjustments(
  tx: Prisma.TransactionClient,
  chargeIds: readonly string[],
): Promise<void> {
  for (const chargeId of chargeIds) {
    const charge = await tx.saasCharge.findUnique({
      where: { id: chargeId },
      select: { organizationId: true, lines: true },
    });
    if (!charge) continue;
    const lines = Array.isArray(charge.lines)
      ? (charge.lines as unknown as ChargeLine[])
      : [];
    for (const line of lines) {
      if (line.amountCents >= 0) continue;
      if (line.code.startsWith(CREDIT_LINE_PREFIX)) {
        const entry = await tx.saasCreditLedgerEntry.findUnique({
          where: { id: line.code.slice(CREDIT_LINE_PREFIX.length) },
          include: { wallet: true },
        });
        if (!entry) continue;
        await applyCreditEntryInTx(tx, {
          organizationId: entry.wallet.organizationId,
          productKey: entry.wallet.productKey,
          kind: "charge_restored",
          amountCents: -line.amountCents,
          idempotencyKey: `credit-restore:${entry.id}`,
          refType: "charge",
          refId: chargeId,
          reason: "Cobrança encerrada sem pagamento",
        });
      } else if (line.code.startsWith(DISCOUNT_LINE_PREFIX)) {
        await tx.saasCouponRedemption.updateMany({
          where: {
            id: line.code.slice(DISCOUNT_LINE_PREFIX.length),
            cyclesUsed: { gt: 0 },
          },
          data: { cyclesUsed: { decrement: 1 } },
        });
      }
    }
  }
}

function toRule(coupon: {
  discountType: "PERCENT" | "FIXED";
  discountValue: number;
  packages: string[];
  products: string[];
  durationCycles: number;
  validFrom: Date | null;
  validUntil: Date | null;
  usageLimit: number | null;
  usageCount: number;
  status: "ACTIVE" | "PAUSED";
  deletedAt: Date | null;
}): CouponRule {
  return {
    type: coupon.discountType,
    value: coupon.discountValue,
    packages: coupon.packages,
    products: coupon.products,
    durationCycles: coupon.durationCycles,
    validFrom: coupon.validFrom,
    validUntil: coupon.validUntil,
    usageLimit: coupon.usageLimit,
    usageCount: coupon.usageCount,
    status: coupon.status,
    deletedAt: coupon.deletedAt,
  };
}
