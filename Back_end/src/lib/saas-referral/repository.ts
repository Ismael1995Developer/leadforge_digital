/**
 * Indicações e afiliados (Feature-021.6).
 *
 * - Cliente: cada organização tem UM código (criado na primeira consulta) e vê
 *   quantos indicou e quantos pagaram. A organização vem do tenant da SESSÃO.
 * - Cadastro: `?ref=` vira uma atribuição por pessoa (`attributeSignup`),
 *   dentro da transação do cadastro; código desconhecido é ignorado.
 * - Conversão (rotina): quando a organização da pessoa paga a primeira
 *   cobrança, a atribuição vira `CONVERTED` UMA vez. Indicação: recompensa em
 *   assentos via `adminGrantAddon` (idempotente pela chave). Afiliado:
 *   comissão REGISTRADA a pagar; o pagamento real fica fora desta feature.
 */

import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { BadRequestError } from "@backend/lib/api-errors";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { adminGrantAddon } from "@backend/lib/saas-catalog/admin-grants";
import { ANNOUNCEMENT_OWNER } from "@backend/lib/saas-announcements/owner";
import {
  provisionIdempotencyKey,
  SIGNUP_PRODUCT_KEYS,
} from "@backend/lib/saas-signup/key";
import { cleanText } from "@backend/lib/saas-help/validation";
import type { AdminReferralDTO, FlowReferralDTO } from "./status";
import { commissionOf, generateReferralCode, REFERRAL_REWARD } from "./code";

type Db = PrismaClient | Prisma.TransactionClient;

export const affiliateCreateSchema = z
  .object({
    name: z.string().transform(cleanText).pipe(z.string().min(2).max(120)),
    email: z.string().trim().email().max(200),
    commissionBps: z.number().int().min(1).max(5000),
  })
  .strict();

/** Código da organização (cria na primeira vez; corrida resolve pelo índice único). */
export async function getOrCreateOrganizationCode(
  db: Db,
  organizationId: string,
): Promise<string> {
  const existing = await db.saasReferralCode.findUnique({
    where: { organizationId },
    select: { code: true },
  });
  if (existing) return existing.code;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const row = await db.saasReferralCode.create({
        data: {
          code: generateReferralCode(),
          kind: "REFERRAL",
          organizationId,
        },
        select: { code: true },
      });
      return row.code;
    } catch (e) {
      if (
        !(e instanceof Prisma.PrismaClientKnownRequestError) ||
        e.code !== "P2002"
      ) {
        throw e;
      }
      // Ou outra chamada criou o da organização, ou o código colidiu.
      const raced = await db.saasReferralCode.findUnique({
        where: { organizationId },
        select: { code: true },
      });
      if (raced) return raced.code;
    }
  }
  throw new Error("Não foi possível gerar o código de indicação.");
}

export async function getFlowReferral(
  db: Db,
  organizationId: string,
): Promise<FlowReferralDTO> {
  const code = await getOrCreateOrganizationCode(db, organizationId);
  const row = await db.saasReferralCode.findUniqueOrThrow({
    where: { code },
    select: { id: true },
  });
  const [referred, converted] = await Promise.all([
    db.saasReferralAttribution.count({ where: { codeId: row.id } }),
    db.saasReferralAttribution.count({
      where: { codeId: row.id, status: "CONVERTED" },
    }),
  ]);
  return {
    code,
    referred,
    converted,
    rewardSeats: REFERRAL_REWARD.amount,
    rewardMonths: REFERRAL_REWARD.months,
  };
}

/**
 * Registra a atribuição no cadastro. Chamar DENTRO da transação do cadastro.
 * Código inexistente/inativo: não faz nada (o cadastro nunca falha por isso).
 */
export async function attributeSignup(
  tx: Prisma.TransactionClient,
  input: { code: string | null; userId: string },
): Promise<void> {
  if (!input.code) return;
  const code = await tx.saasReferralCode.findFirst({
    where: { code: input.code, active: true },
    select: { id: true },
  });
  if (!code) return;
  await tx.saasReferralAttribution.create({
    data: { codeId: code.id, referredUserId: input.userId },
  });
}

export async function createAffiliate(
  db: Db,
  input: z.infer<typeof affiliateCreateSchema>,
): Promise<AdminReferralDTO> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const row = await db.saasReferralCode.create({
        data: {
          code: generateReferralCode(),
          kind: "AFFILIATE",
          affiliateName: input.name,
          affiliateEmail: input.email.toLowerCase(),
          commissionBps: input.commissionBps,
        },
      });
      return {
        id: row.id,
        code: row.code,
        kind: "AFFILIATE",
        label: input.name,
        commissionBps: input.commissionBps,
        active: true,
        referred: 0,
        converted: 0,
        commissionPayableCents: 0,
      };
    } catch (e) {
      if (
        !(e instanceof Prisma.PrismaClientKnownRequestError) ||
        e.code !== "P2002"
      ) {
        throw e;
      }
    }
  }
  throw new BadRequestError("Não foi possível gerar o código.");
}

export async function setCodeActive(
  db: Db,
  id: string,
  active: boolean,
): Promise<void> {
  const r = await db.saasReferralCode.updateMany({
    where: { id },
    data: { active },
  });
  if (r.count !== 1) throw new BadRequestError("código inexistente");
}

export async function listAdminReferrals(db: Db): Promise<AdminReferralDTO[]> {
  const codes = await db.saasReferralCode.findMany({
    orderBy: { createdAt: "desc" },
    take: 300,
    include: {
      organization: { select: { name: true } },
      attributions: { select: { status: true, commissionCents: true } },
    },
  });
  return codes.map((c) => ({
    id: c.id,
    code: c.code,
    kind: c.kind,
    label:
      c.kind === "AFFILIATE"
        ? (c.affiliateName ?? "Afiliado")
        : (c.organization?.name ?? "Organização"),
    commissionBps: c.commissionBps,
    active: c.active,
    referred: c.attributions.length,
    converted: c.attributions.filter((a) => a.status === "CONVERTED").length,
    commissionPayableCents: c.attributions.reduce(
      (sum, a) => sum + (a.commissionCents ?? 0),
      0,
    ),
  }));
}

/** Valor da primeira cobrança paga da organização; `null` se ainda não pagou. */
export async function firstPaidAmountCents(
  db: Db,
  organizationId: string,
): Promise<number | null> {
  const charge = await db.saasCharge.findFirst({
    where: { organizationId, status: "paid" },
    orderBy: { paidAt: "asc" },
    select: { amountCents: true },
  });
  return charge ? charge.amountCents : null;
}

/**
 * Rotina: converte as atribuições cuja organização já pagou a primeira
 * cobrança. Idempotente e segura de repetir: a recompensa tem chave própria e a
 * virada de estado só vale uma vez (`PENDING` → `CONVERTED` com guarda).
 */
export async function processConversions(
  db: PrismaClient,
  now: Date = new Date(),
  /** Injetável só para teste: o livro financeiro não se monta em fixture. */
  paidLookup: (
    db: Db,
    organizationId: string,
  ) => Promise<number | null> = firstPaidAmountCents,
): Promise<{ checked: number; converted: number }> {
  const pending = await db.saasReferralAttribution.findMany({
    where: { status: "PENDING" },
    orderBy: { createdAt: "asc" },
    take: 200,
    include: { code: true },
  });
  let converted = 0;
  for (const attribution of pending) {
    try {
      // Bug-034: a provisão nasce com o produto do cadastro (Flow ou LegisPro).
      const provision = await db.saasProvision.findFirst({
        where: {
          idempotencyKey: {
            in: SIGNUP_PRODUCT_KEYS.map((productKey) =>
              provisionIdempotencyKey(attribution.referredUserId, productKey),
            ),
          },
        },
        orderBy: { createdAt: "asc" },
        select: { organizationId: true },
      });
      if (!provision) continue;
      const firstPaid = await paidLookup(db, provision.organizationId);
      if (firstPaid === null) continue;

      let rewardGrantId: string | null = null;
      let commissionCents: number | null = null;
      if (
        attribution.code.kind === "REFERRAL" &&
        attribution.code.organizationId
      ) {
        const periodEndsAt = new Date(now);
        periodEndsAt.setUTCMonth(
          periodEndsAt.getUTCMonth() + REFERRAL_REWARD.months,
        );
        const grant = await adminGrantAddon({
          organizationId: attribution.code.organizationId,
          actorId: "system:referral",
          productKey: REFERRAL_REWARD.productKey,
          moduleKey: REFERRAL_REWARD.moduleKey,
          stack: "add",
          metric: REFERRAL_REWARD.metric,
          amount: REFERRAL_REWARD.amount,
          periodEndsAt,
          idempotencyKey: `referral:${attribution.id}`,
        });
        rewardGrantId = grant.id;
      } else if (attribution.code.commissionBps) {
        commissionCents = commissionOf(
          firstPaid,
          attribution.code.commissionBps,
        );
      }

      const flipped = await db.saasReferralAttribution.updateMany({
        where: { id: attribution.id, status: "PENDING" },
        data: {
          status: "CONVERTED",
          convertedAt: now,
          rewardGrantId,
          commissionCents,
        },
      });
      if (flipped.count === 1) converted += 1;
    } catch (error) {
      // Uma indicação com problema não trava as demais: fica PENDING e a
      // próxima rodada tenta de novo; a trilha guarda só o tipo do erro.
      await logCommercialEvent({
        tenantId: ANNOUNCEMENT_OWNER.tenantId,
        space: ANNOUNCEMENT_OWNER.space,
        type: "saas.referral_conversion_failed",
        message: "Falha ao converter uma indicação.",
        metadata: {
          attributionId: attribution.id,
          reason: error instanceof Error ? error.name : "erro",
        },
      });
    }
  }
  return { checked: pending.length, converted };
}
