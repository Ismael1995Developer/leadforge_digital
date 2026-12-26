/**
 * Gestão dos convênios (Feature-078), lado da agência. Só Master com 2FA (a
 * borda exige). Cadastro na trilha comercial, como os cupons; decisão sobre um
 * cliente no `SaasGrantEvent` (imutável), na MESMA transação da mudança.
 *
 * `SaasAdminAction` não serve aqui: exige uma assinatura, e a adesão pode
 * existir antes dela.
 *
 * Editar um convênio vale só para novas adesões: cada adesão guarda as
 * condições dela. Encerrar é definitivo e corta o desconto de todos na próxima
 * cobrança.
 */

import { Prisma, type PrismaClient } from "@prisma/client";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api-errors";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";
import { currentSignupRelease } from "@backend/lib/saas-catalog/release";
import {
  resolveTrialPolicy,
  versionTrialDays,
} from "@backend/lib/saas-catalog/trial-policy";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";
import { trialClaimKeyringFromEnv } from "@backend/lib/saas-signup/trial-claim";

import {
  PROFILE_FIELDS,
  displayStatus,
  statusChangeRefusal,
  type AgreementDisplayStatus,
  type AgreementProfile,
  type AgreementStatus,
} from "./profile";
import { cpfDigest, oabDigest } from "./identity";
import { sendAgreementMail, type AgreementMailKind } from "./mail";
import {
  agreementRulesSchema,
  agreementTerms,
  describeDiscount,
  parseTerms,
  type AgreementRule,
} from "./rules";
import {
  agreementCreateSchema,
  type AgreementCreate,
  type AgreementUpdate,
} from "./validation";

type Tx = Prisma.TransactionClient;
const PRODUCT_KEY = "erp_juridico" as const;

export interface AdminAgreementDTO {
  id: string;
  code: string;
  partnerName: string;
  rules: AgreementRule[];
  discount: string | null;
  approvalMode: "auto" | "discount_after_approval";
  validFrom: string | null;
  validUntil: string | null;
  usageLimit: number | null;
  status: AgreementStatus;
  /** O que a tela mostra: inclui "expirado", que é calculado. */
  displayStatus: AgreementDisplayStatus;
  profile: AgreementProfile;
  hasLogo: boolean;
  documentName: string | null;
  counts: { pending: number; approved: number; rejected: number };
  createdAt: string;
}

export interface AdminAgreementList {
  items: AdminAgreementDTO[];
  /** Teto e chave do teste hoje, para o painel avisar antes de divulgar. */
  trial: { enabled: boolean; maxDays: number };
}

export interface AdminRedemptionDTO {
  id: string;
  agreementCode: string;
  organizationName: string;
  holderName: string | null;
  email: string | null;
  oabUf: string | null;
  /** O que há para conferir antes de aprovar. */
  checks: { oab: boolean; cpf: boolean };
  discount: string | null;
  source: string;
  status: "pending" | "approved" | "rejected";
  benefitActive: boolean;
  reviewedAt: string | null;
  reviewReason: string | null;
  createdAt: string;
}

type AgreementRow = Prisma.SaasPartnerAgreementGetPayload<object>;

function toDTO(
  row: AgreementRow,
  counts: AdminAgreementDTO["counts"],
  now: Date = new Date(),
): AdminAgreementDTO {
  const rules = agreementRulesSchema.parse(row.rules);
  return {
    id: row.id,
    code: row.code,
    partnerName: row.partnerName,
    rules,
    discount: describeDiscount(agreementTerms(rules)),
    approvalMode: row.approvalMode as AdminAgreementDTO["approvalMode"],
    validFrom: row.validFrom?.toISOString() ?? null,
    validUntil: row.validUntil?.toISOString() ?? null,
    usageLimit: row.usageLimit,
    status: row.status as AgreementStatus,
    displayStatus: displayStatus(row, now),
    profile: Object.fromEntries(
      PROFILE_FIELDS.map((f) => [f, row[f]]),
    ) as unknown as AgreementProfile,
    hasLogo: row.logoPath !== null,
    documentName: row.documentName,
    counts,
    createdAt: row.createdAt.toISOString(),
  };
}

const date = (iso: string | null | undefined) => (iso ? new Date(iso) : null);

/** `fields`: só o NOME do que mudou; contato e CNPJ não vão para a trilha. */
export async function auditAgreement(
  actorId: string,
  action: "created" | "updated",
  row: Pick<AgreementRow, "id" | "code" | "status">,
  fields: readonly string[] = [],
) {
  await logCommercialEvent({
    tenantId: AGENCY_CRM_TENANT_ID,
    space: AGENCY_CRM_SPACE,
    type: "saas.agreement_changed",
    message: `Convênio do SaaS ${row.code} ${action}`,
    userId: actorId,
    metadata: {
      action,
      agreementId: row.id,
      code: row.code,
      status: row.status,
      fields: [...fields],
    },
  });
}

const comparable = (v: unknown) =>
  v instanceof Date ? v.toISOString() : JSON.stringify(v ?? null);

/** Campos que mudaram entre as duas linhas, para o histórico. PURA. */
export function changedFields(
  before: AgreementRow,
  after: AgreementRow,
): string[] {
  const fields = [
    ...PROFILE_FIELDS,
    "partnerName",
    "approvalMode",
    "validFrom",
    "validUntil",
    "usageLimit",
    "status",
  ] as const;
  const out: string[] = fields.filter(
    (f) => comparable(before[f]) !== comparable(after[f]),
  );
  // O JSONB reordena as chaves: compara depois de passar pelo mesmo esquema.
  const rules = (row: AgreementRow) =>
    JSON.stringify(agreementRulesSchema.parse(row.rules));
  if (rules(before) !== rules(after)) out.push("rules");
  return out;
}

async function productOr409(db: Pick<Tx, "saasProduct">) {
  const product = await db.saasProduct.findUnique({
    where: { key: PRODUCT_KEY },
    select: { id: true },
  });
  if (!product)
    throw new ConflictError("O LegisPro ainda não está no catálogo.");
  return product;
}

async function countsOf(
  db: Pick<Tx, "saasPartnerAgreementRedemption">,
  ids: string[],
) {
  const out = new Map<string, AdminAgreementDTO["counts"]>(
    ids.map((id) => [id, { pending: 0, approved: 0, rejected: 0 }]),
  );
  const rows = await db.saasPartnerAgreementRedemption.groupBy({
    by: ["agreementId", "status"],
    where: { agreementId: { in: ids } },
    _count: { _all: true },
  });
  for (const r of rows) {
    const c = out.get(r.agreementId);
    if (c) c[r.status as keyof typeof c] = r._count._all;
  }
  return out;
}

const oneCount = async (db: PrismaClient, id: string) =>
  (await countsOf(db, [id])).get(id)!;

async function trialNow(
  db: PrismaClient,
  now: Date,
): Promise<AdminAgreementList["trial"]> {
  const product = await db.saasProduct.findUnique({
    where: { key: PRODUCT_KEY },
    select: { id: true },
  });
  const release = await currentSignupRelease(db, PRODUCT_KEY, now);
  return {
    enabled: product
      ? (await resolveTrialPolicy(db, product.id, now)).enabled
      : false,
    maxDays: release ? await versionTrialDays(db, release.offerVersionId) : 0,
  };
}

export async function listAgreements(
  db: PrismaClient,
  now: Date = new Date(),
): Promise<AdminAgreementList> {
  const rows = await db.saasPartnerAgreement.findMany({
    where: { product: { key: PRODUCT_KEY } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const counts = await countsOf(
    db,
    rows.map((r) => r.id),
  );
  return {
    items: rows.map((r) => toDTO(r, counts.get(r.id)!, now)),
    trial: await trialNow(db, now),
  };
}

export interface AgreementHistoryItem {
  id: string;
  at: string;
  action: "created" | "updated";
  /** Nome técnico do que mudou; o rótulo é da tela. */
  fields: string[];
  status: string | null;
  actorName: string | null;
}

export interface AdminAgreementDetail {
  item: AdminAgreementDTO;
  trial: AdminAgreementList["trial"];
  history: AgreementHistoryItem[];
}

const HISTORY_LIMIT = 50;

/** Um convênio, com o histórico do cadastro (Feature-079). */
export async function getAgreement(
  db: PrismaClient,
  id: string,
  now: Date = new Date(),
): Promise<AdminAgreementDetail> {
  const row = await db.saasPartnerAgreement.findFirst({
    where: { id, product: { key: PRODUCT_KEY } },
  });
  if (!row) throw new NotFoundError("convênio inexistente");
  const events = await db.commercialFlowEvent.findMany({
    where: {
      tenantId: AGENCY_CRM_TENANT_ID,
      space: AGENCY_CRM_SPACE,
      type: "saas.agreement_changed",
      metadata: { path: ["agreementId"], equals: id },
    },
    orderBy: { createdAt: "desc" },
    take: HISTORY_LIMIT,
    select: { id: true, createdAt: true, createdById: true, metadata: true },
  });
  const actors = await db.user.findMany({
    where: {
      id: { in: events.flatMap((e) => (e.createdById ? [e.createdById] : [])) },
    },
    select: { id: true, name: true },
  });
  const names = new Map(actors.map((a) => [a.id, a.name]));
  return {
    item: toDTO(row, await oneCount(db, id), now),
    trial: await trialNow(db, now),
    history: events.map((e) => {
      const m = (e.metadata ?? {}) as Record<string, unknown>;
      return {
        id: e.id,
        at: e.createdAt.toISOString(),
        action: m.action === "created" ? "created" : "updated",
        fields: Array.isArray(m.fields)
          ? m.fields.filter((f): f is string => typeof f === "string")
          : [],
        status: typeof m.status === "string" ? m.status : null,
        actorName: e.createdById ? (names.get(e.createdById) ?? null) : null,
      };
    }),
  };
}

/**
 * Cria ou alinha o cupom do convênio. Ele existe para a cobrança passar pelo
 * caminho dos cupons; o valor aplicado sai sempre das condições da adesão.
 */
async function syncCoupon(
  tx: Tx,
  actorId: string,
  agreement: { code: string; partnerName: string; couponId: string | null },
  rules: readonly AgreementRule[],
): Promise<string | null> {
  const terms = agreementTerms(rules);
  if (!terms.discount) return agreement.couponId;
  const data = {
    description: `Convênio ${agreement.partnerName}`.slice(0, 200),
    discountType: terms.discount.discountType,
    discountValue: terms.discount.value,
    durationCycles: Math.min(terms.discount.months ?? 24, 24),
    packages: terms.plans.packages,
    products: [PRODUCT_KEY],
    updatedById: actorId,
  };
  if (agreement.couponId) {
    await tx.saasCoupon.update({ where: { id: agreement.couponId }, data });
    return agreement.couponId;
  }
  const coupon = await tx.saasCoupon.create({
    data: { ...data, code: agreement.code, createdById: actorId },
    select: { id: true },
  });
  return coupon.id;
}

const isDuplicate = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === "P2002";

export async function createAgreement(
  db: PrismaClient,
  actorId: string,
  input: AgreementCreate,
): Promise<AdminAgreementDTO> {
  try {
    const row = await saasTransaction(db, async (tx) => {
      const product = await productOr409(tx);
      // Cupom comum com o mesmo código tornaria o campo ambíguo.
      const taken = await tx.saasCoupon.count({
        where: { code: input.code, deletedAt: null },
      });
      if (taken > 0) {
        throw new ConflictError("Já existe um cupom com este código.");
      }
      const couponId = await syncCoupon(
        tx,
        actorId,
        { code: input.code, partnerName: input.partnerName, couponId: null },
        input.rules,
      );
      return tx.saasPartnerAgreement.create({
        data: {
          code: input.code,
          partnerName: input.partnerName,
          productId: product.id,
          couponId,
          rules: input.rules as unknown as Prisma.InputJsonValue,
          approvalMode: input.approvalMode,
          validFrom: date(input.validFrom),
          validUntil: date(input.validUntil),
          usageLimit: input.usageLimit,
          status: input.status,
          ...input.profile,
          createdById: actorId,
          updatedById: actorId,
        },
      });
    });
    await auditAgreement(actorId, "created", row);
    return toDTO(row, { pending: 0, approved: 0, rejected: 0 });
  } catch (error) {
    if (isDuplicate(error)) {
      throw new ConflictError(
        "Já existe um convênio ou cupom com este código.",
      );
    }
    throw error;
  }
}

export async function updateAgreement(
  db: PrismaClient,
  actorId: string,
  id: string,
  patch: AgreementUpdate,
): Promise<AdminAgreementDTO> {
  let cut: string[] = [];
  let fields: string[] = [];
  const row = await saasTransaction(db, async (tx) => {
    // Mesma trava da adesão: limite e situação não mudam no meio de uma.
    await tx.$queryRaw`SELECT "id" FROM "SaasPartnerAgreement" WHERE "id" = ${id} FOR UPDATE`;
    const current = await tx.saasPartnerAgreement.findUnique({ where: { id } });
    if (!current) throw new NotFoundError("convênio inexistente");
    if (current.status === "ENDED") {
      throw new BadRequestError("Convênio encerrado não pode ser alterado.");
    }
    const nextStatus = patch.status ?? (current.status as AgreementStatus);
    const refusal = statusChangeRefusal(
      current.status as AgreementStatus,
      nextStatus,
    );
    if (refusal) throw new BadRequestError(refusal);
    const merged = agreementCreateSchema.safeParse({
      code: current.code,
      partnerName: patch.partnerName ?? current.partnerName,
      rules: patch.rules ?? current.rules,
      approvalMode: patch.approvalMode ?? current.approvalMode,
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
    });
    if (!merged.success) {
      throw new BadRequestError(
        merged.error.issues[0]?.message ?? "dados inválidos",
      );
    }
    const data = merged.data;
    const couponId = await syncCoupon(
      tx,
      actorId,
      {
        code: current.code,
        partnerName: data.partnerName,
        couponId: current.couponId,
      },
      data.rules,
    );
    const updated = await tx.saasPartnerAgreement.update({
      where: { id },
      data: {
        partnerName: data.partnerName,
        rules: data.rules as unknown as Prisma.InputJsonValue,
        approvalMode: data.approvalMode,
        validFrom: date(data.validFrom),
        validUntil: date(data.validUntil),
        usageLimit: data.usageLimit,
        couponId,
        status: nextStatus,
        ...patch.profile,
        updatedById: actorId,
      },
    });
    fields = changedFields(current, updated);
    if (updated.status === "ENDED") {
      const affected = await tx.saasPartnerAgreementRedemption.findMany({
        where: { agreementId: id, status: "approved", benefitActive: true },
        select: {
          id: true,
          terms: true,
          organizationId: true,
          productId: true,
        },
      });
      const withDiscount = affected.filter((r) => parseTerms(r.terms).discount);
      cut = withDiscount.map((r) => r.id);
      await tx.saasGrantEvent.createMany({
        data: withDiscount.map((r) => ({
          organizationId: r.organizationId,
          productId: r.productId,
          kind: "agreement_ended",
          payload: {
            redemptionId: r.id,
            agreementId: id,
            code: updated.code,
            actorId,
          },
        })),
      });
    }
    return updated;
  });
  await auditAgreement(actorId, "updated", row, fields);
  // Depois do commit, sem segurar a resposta: o aviso nunca desfaz a decisão.
  void (async () => {
    for (const redemptionId of cut) {
      await sendAgreementMail(db, redemptionId, "benefit_off");
    }
  })();
  return toDTO(row, await oneCount(db, id));
}

// ---------------------------------------------------------------------------
// Adesões
// ---------------------------------------------------------------------------

const redemptionInclude = {
  agreement: { select: { code: true, status: true } },
  organization: { select: { name: true } },
} satisfies Prisma.SaasPartnerAgreementRedemptionInclude;

type RedemptionRow = Prisma.SaasPartnerAgreementRedemptionGetPayload<{
  include: typeof redemptionInclude;
}>;

function redemptionDTO(
  row: RedemptionRow,
  email: string | null,
): AdminRedemptionDTO {
  return {
    id: row.id,
    agreementCode: row.agreement.code,
    organizationName: row.organization.name,
    holderName: row.holderName,
    email,
    oabUf: row.oabUf,
    checks: { oab: row.oabDigest !== null, cpf: row.cpfDigest !== null },
    discount: describeDiscount(parseTerms(row.terms)),
    source: row.source,
    status: row.status as AdminRedemptionDTO["status"],
    benefitActive: row.benefitActive,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    reviewReason: row.reviewReason,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Pendentes primeiro na tela; sem digest na resposta. */
export async function listRedemptions(
  db: PrismaClient,
  filter: { status?: string; convenio?: string },
): Promise<AdminRedemptionDTO[]> {
  const rows = await db.saasPartnerAgreementRedemption.findMany({
    where: {
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.convenio ? { agreementId: filter.convenio } : {}),
    },
    include: redemptionInclude,
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const users = await db.user.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.userId))] } },
    select: { id: true, email: true },
  });
  const emails = new Map(users.map((u) => [u.id, u.email]));
  return rows.map((r) => redemptionDTO(r, emails.get(r.userId) ?? null));
}

export interface RedemptionCheck {
  oab: boolean | null;
  cpf: boolean | null;
  /** Tudo o que a adesão tem para conferir bateu. */
  matches: boolean;
}

/** Compara o que o Master digitou com o HMAC gravado. PURA (fora a chave). */
export function compareIdentity(
  row: {
    oabUf: string | null;
    oabDigest: string | null;
    cpfDigest: string | null;
  },
  input: { oab?: string; cpf?: string },
  env: Record<string, string | undefined> = process.env,
): RedemptionCheck {
  const keyring = trialClaimKeyringFromEnv(env);
  const oab =
    row.oabDigest === null
      ? null
      : Boolean(
          keyring &&
          row.oabUf &&
          input.oab &&
          oabDigest(keyring, row.oabUf, input.oab)?.check.includes(
            row.oabDigest,
          ),
        );
  const cpf =
    row.cpfDigest === null
      ? null
      : Boolean(
          keyring &&
          input.cpf &&
          cpfDigest(keyring, input.cpf)?.check.includes(row.cpfDigest),
        );
  return { oab, cpf, matches: oab !== false && cpf !== false };
}

export async function checkRedemption(
  db: PrismaClient,
  id: string,
  input: { oab?: string; cpf?: string },
): Promise<RedemptionCheck> {
  const row = await db.saasPartnerAgreementRedemption.findUnique({
    where: { id },
    select: { oabUf: true, oabDigest: true, cpfDigest: true },
  });
  if (!row) throw new NotFoundError("adesão inexistente");
  return compareIdentity(row, input);
}

/** Trava a adesão, aplica a mudança e grava o evento na mesma transação. */
async function decide(
  db: PrismaClient,
  id: string,
  actorId: string,
  apply: (row: RedemptionRow) => {
    data: Prisma.SaasPartnerAgreementRedemptionUpdateInput;
    kind: string;
    reason?: string;
    mail: AgreementMailKind | null;
  } | null,
): Promise<AdminRedemptionDTO> {
  let mail: AgreementMailKind | null = null;
  const row = await saasTransaction(db, async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "SaasPartnerAgreementRedemption" WHERE "id" = ${id} FOR UPDATE`;
    const current = await tx.saasPartnerAgreementRedemption.findUnique({
      where: { id },
      include: redemptionInclude,
    });
    if (!current) throw new NotFoundError("adesão inexistente");
    const change = apply(current);
    // Duplo clique: já está como pedido.
    if (!change) return current;
    const updated = await tx.saasPartnerAgreementRedemption.update({
      where: { id },
      data: change.data,
      include: redemptionInclude,
    });
    await tx.saasGrantEvent.create({
      data: {
        organizationId: current.organizationId,
        productId: current.productId,
        kind: change.kind,
        payload: {
          redemptionId: id,
          agreementId: current.agreementId,
          code: current.agreement.code,
          actorId,
          ...(change.reason ? { reason: change.reason } : {}),
        },
      },
    });
    mail =
      change.mail && parseTerms(current.terms).discount ? change.mail : null;
    return updated;
  });
  if (mail) void sendAgreementMail(db, id, mail);
  const user = await db.user.findUnique({
    where: { id: row.userId },
    select: { email: true },
  });
  return redemptionDTO(row, user?.email ?? null);
}

/** Aprovar exige que os dados digitados pelo Master confiram com a adesão. */
export function approveRedemption(
  db: PrismaClient,
  actorId: string,
  id: string,
  input: { oab?: string; cpf?: string },
  now: Date = new Date(),
): Promise<AdminRedemptionDTO> {
  return decide(db, id, actorId, (row) => {
    if (row.status === "approved") return null;
    if (row.status === "rejected") {
      throw new BadRequestError(
        "Adesão rejeitada: o cliente precisa aderir de novo.",
      );
    }
    if (row.agreement.status === "ENDED") {
      throw new BadRequestError("O convênio foi encerrado.");
    }
    if (!compareIdentity(row, input).matches) {
      throw new BadRequestError(
        "Os dados digitados não conferem com os informados pelo cliente.",
      );
    }
    return {
      data: {
        status: "approved",
        benefitActive: true,
        reviewedBy: actorId,
        reviewedAt: now,
        reviewReason: null,
      },
      kind: "agreement_approved",
      mail: "approved",
    };
  });
}

/**
 * Rejeitar libera a OAB/CPF e corta o desconto já aprovado na próxima
 * cobrança. Os dias grátis concedidos não mudam (a concessão é imutável).
 */
export function rejectRedemption(
  db: PrismaClient,
  actorId: string,
  id: string,
  reason: string,
  now: Date = new Date(),
): Promise<AdminRedemptionDTO> {
  return decide(db, id, actorId, (row) => {
    if (row.status === "rejected") return null;
    return {
      data: {
        status: "rejected",
        reviewedBy: actorId,
        reviewedAt: now,
        reviewReason: reason,
      },
      kind: "agreement_rejected",
      reason,
      mail:
        row.status === "approved" && row.benefitActive ? "benefit_off" : null,
    };
  });
}

/** Liga ou desliga o desconto deste cliente, a partir da próxima cobrança. */
export function setRedemptionBenefit(
  db: PrismaClient,
  actorId: string,
  id: string,
  input: { active: boolean; reason: string },
  now: Date = new Date(),
): Promise<AdminRedemptionDTO> {
  return decide(db, id, actorId, (row) => {
    if (row.status !== "approved") {
      throw new BadRequestError("Só uma adesão aprovada tem desconto.");
    }
    if (row.agreement.status === "ENDED") {
      throw new BadRequestError("O convênio foi encerrado.");
    }
    if (row.benefitActive === input.active) return null;
    return {
      data: {
        benefitActive: input.active,
        reviewedBy: actorId,
        reviewedAt: now,
        reviewReason: input.reason,
      },
      kind: input.active ? "agreement_benefit_on" : "agreement_benefit_off",
      reason: input.reason,
      mail: input.active ? "benefit_on" : "benefit_off",
    };
  });
}
