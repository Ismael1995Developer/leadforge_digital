/**
 * Cupons de desconto de plano do SaaS, lado da agência (Feature-020.4).
 * Só Master (a borda exige). Cadastrar, editar, pausar, apagar (soft delete) e
 * SIMULAR o desconto com o preço da oferta publicada. Aplicar o cupom na
 * cobrança espera o billing ser ligado: nada aqui altera cotação, cobrança ou
 * assinatura.
 */

import { Prisma, type PrismaClient, type SaasCoupon } from "@prisma/client";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api-errors";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { parseOfferSnapshot } from "@backend/lib/saas-catalog/publication";
import { priceCharge } from "@backend/lib/saas-billing/pricing";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";

import {
  COUPON_REFUSAL_MESSAGE,
  evaluateCoupon,
  type CouponRefusal,
  type CouponRule,
} from "./evaluate";
import {
  couponCreateSchema,
  type CouponCreate,
  type CouponSimulate,
  type CouponUpdate,
} from "./validation";

type Db = PrismaClient;

export interface AdminCouponDTO {
  id: string;
  code: string;
  description: string | null;
  discountType: "PERCENT" | "FIXED";
  discountValue: number;
  packages: string[];
  products: string[];
  durationCycles: number;
  validFrom: string | null;
  validUntil: string | null;
  usageLimit: number | null;
  usageCount: number;
  status: "ACTIVE" | "PAUSED";
  /** Motivo de recuperação (remarketing) a que o cupom serve; nulo = comum. */
  remarketingReason: string | null;
  /** Feature-078: cupom de um convênio; só muda pela aba Convênios. */
  agreement: boolean;
  createdAt: string;
}

export type CouponSimulation =
  | {
      ok: true;
      baseCents: number;
      discountCents: number;
      finalCents: number;
      durationCycles: number;
    }
  | { ok: false; reason: CouponRefusal; message: string };

type CouponRow = SaasCoupon & { agreement?: { id: string } | null };

const withAgreement = { agreement: { select: { id: true } } } as const;

function toDTO(row: CouponRow): AdminCouponDTO {
  return {
    id: row.id,
    code: row.code,
    description: row.description,
    discountType: row.discountType,
    discountValue: row.discountValue,
    packages: row.packages,
    products: row.products,
    durationCycles: row.durationCycles,
    validFrom: row.validFrom?.toISOString() ?? null,
    validUntil: row.validUntil?.toISOString() ?? null,
    usageLimit: row.usageLimit,
    usageCount: row.usageCount,
    status: row.status,
    remarketingReason: row.remarketingReason,
    agreement: row.agreement != null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Linha do banco → regra pura (nomes do domínio, não os da coluna). */
function ruleOf(row: SaasCoupon | null): CouponRule | null {
  return row
    ? {
        type: row.discountType,
        value: row.discountValue,
        packages: row.packages,
        products: row.products,
        durationCycles: row.durationCycles,
        validFrom: row.validFrom,
        validUntil: row.validUntil,
        usageLimit: row.usageLimit,
        usageCount: row.usageCount,
        status: row.status,
        deletedAt: row.deletedAt,
      }
    : null;
}

const date = (iso: string | null | undefined) => (iso ? new Date(iso) : null);

async function audit(
  actorId: string,
  action: "created" | "updated" | "deleted",
  row: Pick<SaasCoupon, "id" | "code" | "status">,
) {
  // Depois do commit; nunca lança. Só o código e a situação, sem dado pessoal.
  await logCommercialEvent({
    tenantId: AGENCY_CRM_TENANT_ID,
    space: AGENCY_CRM_SPACE,
    type: "saas.coupon_changed",
    message: `Cupom do SaaS ${row.code} ${action}`,
    userId: actorId,
    metadata: { action, couponId: row.id, code: row.code, status: row.status },
  });
}

function dataOf(input: CouponCreate) {
  return {
    code: input.code,
    description: input.description ?? null,
    discountType: input.discountType,
    discountValue: input.discountValue,
    packages: input.packages,
    products: input.products,
    durationCycles: input.durationCycles,
    validFrom: date(input.validFrom),
    validUntil: date(input.validUntil),
    usageLimit: input.usageLimit ?? null,
    status: input.status,
    remarketingReason: input.remarketingReason ?? null,
  };
}

function isDuplicateCode(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

export async function listCoupons(db: Db): Promise<AdminCouponDTO[]> {
  const rows = await db.saasCoupon.findMany({
    where: { deletedAt: null },
    include: withAgreement,
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return rows.map(toDTO);
}

export async function createCoupon(
  db: Db,
  actorId: string,
  input: CouponCreate,
): Promise<AdminCouponDTO> {
  try {
    const row = await db.saasCoupon.create({
      data: { ...dataOf(input), createdById: actorId, updatedById: actorId },
    });
    await audit(actorId, "created", row);
    return toDTO(row);
  } catch (error) {
    // Índice parcial: um código só entre os não apagados.
    if (isDuplicateCode(error))
      throw new ConflictError("Já existe um cupom com este código.");
    throw error;
  }
}

/** Cupom comum vivo. O de convênio é recusado: quem o mantém é o convênio. */
async function liveOr404(db: Db, id: string): Promise<SaasCoupon> {
  const row = await db.saasCoupon.findFirst({
    where: { id, deletedAt: null },
    include: withAgreement,
  });
  if (!row) throw new NotFoundError("cupom inexistente");
  if (row.agreement) {
    throw new BadRequestError(
      "Este cupom pertence a um convênio. Altere na aba Convênios.",
    );
  }
  return row;
}

export async function updateCoupon(
  db: Db,
  actorId: string,
  id: string,
  patch: CouponUpdate,
): Promise<AdminCouponDTO> {
  const current = await liveOr404(db, id);
  // Com uso já registrado o código não muda: ele identifica o que foi usado.
  if (
    patch.code !== undefined &&
    patch.code !== current.code &&
    current.usageCount > 0
  ) {
    throw new BadRequestError("Cupom já usado: o código não pode mudar.");
  }
  const merged = couponCreateSchema.safeParse({
    code: patch.code ?? current.code,
    description:
      patch.description === undefined ? current.description : patch.description,
    discountType: patch.discountType ?? current.discountType,
    discountValue: patch.discountValue ?? current.discountValue,
    packages: patch.packages ?? current.packages,
    products: patch.products ?? current.products,
    durationCycles: patch.durationCycles ?? current.durationCycles,
    validFrom:
      patch.validFrom === undefined
        ? (current.validFrom?.toISOString() ?? null)
        : patch.validFrom,
    validUntil:
      patch.validUntil === undefined
        ? (current.validUntil?.toISOString() ?? null)
        : patch.validUntil,
    usageLimit:
      patch.usageLimit === undefined ? current.usageLimit : patch.usageLimit,
    status: patch.status ?? current.status,
    remarketingReason:
      patch.remarketingReason === undefined
        ? current.remarketingReason
        : patch.remarketingReason,
  });
  if (!merged.success) throw new BadRequestError("dados inválidos");
  if (
    merged.data.usageLimit != null &&
    merged.data.usageLimit < current.usageCount
  ) {
    throw new BadRequestError(
      "O limite não pode ficar abaixo dos usos já feitos.",
    );
  }
  try {
    const row = await db.saasCoupon.update({
      where: { id },
      data: { ...dataOf(merged.data), updatedById: actorId },
    });
    await audit(actorId, "updated", row);
    return toDTO(row);
  } catch (error) {
    if (isDuplicateCode(error))
      throw new ConflictError("Já existe um cupom com este código.");
    throw error;
  }
}

/** Soft delete: some das listas e libera o código; o registro fica. */
export async function deleteCoupon(
  db: Db,
  actorId: string,
  id: string,
): Promise<void> {
  await liveOr404(db, id);
  const row = await db.saasCoupon.update({
    where: { id },
    data: { deletedAt: new Date(), status: "PAUSED", updatedById: actorId },
  });
  await audit(actorId, "deleted", row);
}

/**
 * Quanto o cupom abateria hoje, com o preço da última oferta PUBLICADA do
 * produto. O corpo só escolhe produto, plano e ciclo; o valor sai do servidor.
 */
export async function simulateCoupon(
  db: Db,
  input: CouponSimulate,
  now: Date = new Date(),
): Promise<CouponSimulation> {
  const coupon = await db.saasCoupon.findFirst({
    where: { code: input.code, deletedAt: null },
  });
  const rule = ruleOf(coupon);

  // 1) Elegibilidade primeiro: o motivo da recusa não depende de preço.
  const eligibility = evaluateCoupon(rule, {
    now,
    packageCode: input.packageCode,
    productKey: input.productKey,
    baseAmountCents: 2,
  });
  if (!eligibility.ok) {
    return {
      ok: false,
      reason: eligibility.reason,
      message: COUPON_REFUSAL_MESSAGE[eligibility.reason],
    };
  }

  // 2) Só então o preço, sempre o da última oferta publicada.
  const product = await db.saasProduct.findUnique({
    where: { key: input.productKey },
    select: { id: true },
  });
  const version = product
    ? await db.saasOfferVersion.findFirst({
        where: { productId: product.id, publishedAt: { not: null } },
        orderBy: { versionNumber: "desc" },
        select: { snapshot: true },
      })
    : null;
  if (!version) {
    throw new BadRequestError("O produto ainda não tem oferta publicada.");
  }
  let base;
  try {
    base = priceCharge(
      parseOfferSnapshot(version.snapshot),
      input.packageCode,
      input.billingCycle,
    );
  } catch {
    throw new BadRequestError(
      "A oferta publicada não tem preço para essa escolha.",
    );
  }

  const result = evaluateCoupon(rule, {
    now,
    packageCode: input.packageCode,
    productKey: input.productKey,
    baseAmountCents: base.amountCents,
  });
  return result.ok
    ? result
    : {
        ok: false,
        reason: result.reason,
        message: COUPON_REFUSAL_MESSAGE[result.reason],
      };
}
