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
import { ANNOUNCEMENT_OWNER } from "@backend/lib/saas-announcements/owner";
import {
  provisionIdempotencyKey,
  SIGNUP_PRODUCT_KEYS,
} from "@backend/lib/saas-signup/key";
import { cleanText } from "@backend/lib/saas-help/validation";
import type { AdminReferralDTO, AffiliateDTO, FlowReferralDTO } from "./status";
import { evaluateAttribution } from "./antifraud";
import { getProgram } from "./growth";
import { generateReferralCode } from "./code";
import { campaignOf, describeCampaign } from "./commission";
import { approveAttribution, type ChargeLookup } from "./rewards";
import { releaseAccruedCommissions } from "./installments";

type Db = PrismaClient | Prisma.TransactionClient;

/** `CONVERTED` é o legado e vale como `APPROVED` (Feature-038). */
const APPROVED_STATES = ["CONVERTED", "APPROVED"] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Campanha do afiliado (Feature-047): percentual (até 50%) OU valor fixo por
 * mensalidade (até R$ 10.000), por 1 a 120 mensalidades ou enquanto for
 * cliente (`commissionMonths: null`). O valor é só a REGRA; quanto pagar é
 * calculado no servidor a cada cobrança paga.
 */
const campaignShape = {
  commissionType: z.enum(["PERCENT", "FIXED"]).default("PERCENT"),
  commissionBps: z.number().int().min(1).max(5000).nullable().optional(),
  commissionFixedCents: z
    .number()
    .int()
    .min(1)
    .max(1_000_000)
    .nullable()
    .optional(),
  commissionMonths: z.number().int().min(1).max(120).nullable().default(1),
};

function campaignIsComplete(
  v: { commissionType: "PERCENT" | "FIXED" } & {
    commissionBps?: number | null;
    commissionFixedCents?: number | null;
  },
): boolean {
  return v.commissionType === "PERCENT"
    ? typeof v.commissionBps === "number"
    : typeof v.commissionFixedCents === "number";
}

export const affiliateCreateSchema = z
  .object({
    name: z.string().transform(cleanText).pipe(z.string().min(2).max(120)),
    email: z.string().trim().email().max(200),
    ...campaignShape,
  })
  .strict()
  .refine(campaignIsComplete, {
    message: "Informe o percentual ou o valor fixo da campanha.",
  });

export const affiliateUpdateSchema = z
  .object({
    name: z
      .string()
      .transform(cleanText)
      .pipe(z.string().min(2).max(120))
      .optional(),
    email: z.string().trim().email().max(200).optional(),
    ...campaignShape,
  })
  .strict()
  .refine(campaignIsComplete, {
    message: "Informe o percentual ou o valor fixo da campanha.",
  });

/**
 * Grava só o campo do tipo escolhido (o outro fica nulo). Mesmos padrões do
 * schema (percentual, 1 mensalidade) para quem chama sem passar pelo Zod.
 */
function campaignData(input: {
  commissionType?: "PERCENT" | "FIXED";
  commissionBps?: number | null;
  commissionFixedCents?: number | null;
  commissionMonths?: number | null;
}) {
  const type = input.commissionType ?? "PERCENT";
  return {
    commissionType: type,
    commissionBps: type === "PERCENT" ? (input.commissionBps ?? null) : null,
    commissionFixedCents:
      type === "FIXED" ? (input.commissionFixedCents ?? null) : null,
    commissionMonths:
      input.commissionMonths === undefined ? 1 : input.commissionMonths,
  };
}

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
  /** Feature-044: o LegisPro pede o programa dele (`erp_juridico`). */
  productKey: string = "leadforge_flow",
): Promise<FlowReferralDTO> {
  const code = await getOrCreateOrganizationCode(db, organizationId);
  const row = await db.saasReferralCode.findUniqueOrThrow({
    where: { code },
    select: { id: true },
  });
  const [referred, converted, eligible, credit, program] = await Promise.all([
    db.saasReferralAttribution.count({
      where: { codeId: row.id, status: { not: "REJECTED" } },
    }),
    db.saasReferralAttribution.count({
      where: { codeId: row.id, status: { in: [...APPROVED_STATES] } },
    }),
    db.saasReferralAttribution.count({
      where: { codeId: row.id, status: "ELIGIBLE" },
    }),
    db.saasCreditWallet.aggregate({
      where: { organizationId },
      _sum: { balanceCents: true },
    }),
    // Benefício vigente do produto do cliente.
    getProgram(db, productKey),
  ]);
  return {
    code,
    referred,
    converted,
    eligible,
    creditBalanceCents: credit._sum.balanceCents ?? 0,
    rewardType: program.rewardType,
    rewardAmount: program.rewardAmount,
    rewardMonths: program.rewardMonths,
    validationDays: program.validationDays,
  };
}

/**
 * Registra a atribuição no cadastro. Chamar DENTRO da transação do cadastro.
 * Código inexistente/inativo: não faz nada (o cadastro nunca falha por isso).
 */
export async function attributeSignup(
  tx: Prisma.TransactionClient,
  input: {
    code: string | null;
    userId: string;
    /** E-mail e produto do cadastro (Feature-038.1: antifraude e programa). */
    email: string;
    productKey: string;
    now?: Date;
  },
): Promise<void> {
  if (!input.code) return;
  const code = await tx.saasReferralCode.findUnique({
    where: { code: input.code },
    select: {
      id: true,
      active: true,
      affiliateEmail: true,
      organization: { select: { tenantId: true } },
    },
  });
  if (!code) return;
  const now = input.now ?? new Date();
  const tenantId = code.organization?.tenantId ?? null;
  const [program, recentForCode, members] = await Promise.all([
    getProgram(tx, input.productKey),
    tx.saasReferralAttribution.count({
      where: {
        codeId: code.id,
        createdAt: { gte: new Date(now.getTime() - DAY_MS) },
      },
    }),
    tenantId
      ? tx.tenantMembership.findMany({
          where: { tenantId },
          select: { user: { select: { email: true } } },
        })
      : Promise.resolve([]),
  ]);
  const rejectReason = evaluateAttribution({
    codeActive: code.active,
    programActive: program.active,
    referrerEmails: members.map((m) => m.user.email),
    affiliateEmail: code.affiliateEmail,
    referredEmail: input.email,
    recentForCode,
  });
  await tx.saasReferralAttribution.create({
    data: {
      codeId: code.id,
      referredUserId: input.userId,
      productKey: input.productKey,
      status: rejectReason ? "REJECTED" : "PENDING",
      rejectReason,
    },
  });
}

/**
 * Conta um acesso ao link do código (Feature-038.1): só o número por dia, sem
 * IP nem identificação. Código desconhecido ou inativo não conta e devolve
 * `false` (o cookie não deve ser gravado). Nunca lança.
 */
export async function registerReferralClick(
  db: Db,
  code: string,
  now: Date = new Date(),
): Promise<boolean> {
  try {
    const row = await db.saasReferralCode.findFirst({
      where: { code, active: true },
      select: { id: true },
    });
    if (!row) return false;
    const day = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    await db.saasReferralClick.upsert({
      where: { codeId_day: { codeId: row.id, day } },
      create: { codeId: row.id, day, count: 1 },
      update: { count: { increment: 1 } },
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Liga a atribuição à organização criada na provisão (Feature-038.1), para o
 * pagamento achar a indicação. Idempotente; também recusa quando a organização
 * indicada é a de quem indica. Nunca lança.
 */
export async function linkAttributionToOrganization(
  db: Db,
  input: { userId: string; organizationId: string },
): Promise<void> {
  try {
    const attribution = await db.saasReferralAttribution.findUnique({
      where: { referredUserId: input.userId },
      select: {
        id: true,
        organizationId: true,
        code: { select: { organizationId: true } },
      },
    });
    if (!attribution || attribution.organizationId) return;
    const same = attribution.code.organizationId === input.organizationId;
    await db.saasReferralAttribution.updateMany({
      where: { id: attribution.id, organizationId: null },
      data: same
        ? {
            organizationId: input.organizationId,
            status: "REJECTED",
            rejectReason: "SAME_ORGANIZATION",
          }
        : { organizationId: input.organizationId },
    });
  } catch {
    // A conversão por rotina ainda acha a organização pela provisão.
  }
}

export async function createAffiliate(
  db: Db,
  input: z.input<typeof affiliateCreateSchema>,
): Promise<AdminReferralDTO> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const row = await db.saasReferralCode.create({
        data: {
          code: generateReferralCode(),
          kind: "AFFILIATE",
          affiliateName: input.name,
          affiliateEmail: input.email.toLowerCase(),
          ...campaignData(input),
        },
      });
      return {
        id: row.id,
        code: row.code,
        kind: "AFFILIATE",
        label: input.name,
        ...campaignDTO(row),
        active: true,
        referred: 0,
        converted: 0,
        eligible: 0,
        canceled: 0,
        rejected: 0,
        clicks30d: 0,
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

/**
 * Muda a campanha (e nome/e-mail) de um afiliado. Vale para as mensalidades
 * pagas DEPOIS: comissões já criadas são retratos e não mudam.
 */
export async function updateAffiliate(
  db: Db,
  id: string,
  input: z.input<typeof affiliateUpdateSchema>,
): Promise<void> {
  const r = await db.saasReferralCode.updateMany({
    where: { id, kind: "AFFILIATE" },
    data: {
      ...(input.name ? { affiliateName: input.name } : {}),
      ...(input.email ? { affiliateEmail: input.email.toLowerCase() } : {}),
      ...campaignData(input),
    },
  });
  if (r.count !== 1) throw new BadRequestError("afiliado inexistente");
}

/**
 * Afiliados com campanha, funil e ganhos (Feature-047.3). Os ganhos saem de
 * UMA consulta agrupada por (afiliado, situação) — sem consulta por afiliado.
 */
export async function listAffiliates(db: Db): Promise<AffiliateDTO[]> {
  const [codes, sums] = await Promise.all([
    db.saasReferralCode.findMany({
      where: { kind: "AFFILIATE" },
      orderBy: { createdAt: "desc" },
      take: 300,
      include: {
        attributions: { select: { status: true } },
        clicks: {
          where: { day: { gte: new Date(Date.now() - 30 * DAY_MS) } },
          select: { count: true },
        },
        demoGrants: {
          where: { revokedAt: null, expiresAt: { gt: new Date() } },
          select: { expiresAt: true },
          orderBy: { expiresAt: "desc" },
          take: 1,
        },
      },
    }),
    db.saasAffiliateCommission.groupBy({
      by: ["codeId", "status"],
      _sum: { amountCents: true },
    }),
  ]);
  const sumOf = (codeId: string, status: string) =>
    sums.find((s) => s.codeId === codeId && s.status === status)?._sum
      .amountCents ?? 0;
  const PAYING = ["ELIGIBLE", ...APPROVED_STATES] as readonly string[];
  return codes.map((c) => ({
    id: c.id,
    code: c.code,
    name: c.affiliateName ?? "Afiliado",
    email: c.affiliateEmail ?? "",
    active: c.active,
    ...campaignDTO(c),
    clicks30d: c.clicks.reduce((sum, k) => sum + k.count, 0),
    referred: c.attributions.length,
    paying: c.attributions.filter((a) => PAYING.includes(a.status)).length,
    accruedCents: sumOf(c.id, "ACCRUED"),
    availableCents: sumOf(c.id, "AVAILABLE"),
    paidCents: sumOf(c.id, "PAID"),
    createdAt: c.createdAt.toISOString(),
    demoExpiresAt: c.demoGrants[0]?.expiresAt.toISOString() ?? null,
  }));
}

/** Campanha no formato da tela (com o texto pronto). */
function campaignDTO(row: {
  commissionType: "PERCENT" | "FIXED";
  commissionBps: number | null;
  commissionFixedCents: number | null;
  commissionMonths: number | null;
}) {
  return {
    commissionType: row.commissionType,
    commissionBps: row.commissionBps,
    commissionFixedCents: row.commissionFixedCents,
    commissionMonths: row.commissionMonths,
    campaignLabel: describeCampaign(campaignOf(row, null)),
  };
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
      clicks: {
        where: { day: { gte: new Date(Date.now() - 30 * DAY_MS) } },
        select: { count: true },
      },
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
    ...campaignDTO(c),
    active: c.active,
    referred: c.attributions.length,
    converted: c.attributions.filter((a) =>
      (APPROVED_STATES as readonly string[]).includes(a.status),
    ).length,
    eligible: c.attributions.filter((a) => a.status === "ELIGIBLE").length,
    canceled: c.attributions.filter((a) => a.status === "CANCELED").length,
    rejected: c.attributions.filter((a) => a.status === "REJECTED").length,
    clicks30d: c.clicks.reduce((sum, k) => sum + k.count, 0),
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

/** Primeira cobrança paga da organização (para atribuições antigas). */
export interface PaidFacts {
  chargeId: string;
  amountCents: number;
  paidAt: Date | null;
}

export async function firstPaidCharge(
  db: Db,
  organizationId: string,
): Promise<PaidFacts | null> {
  const charge = await db.saasCharge.findFirst({
    where: { organizationId, status: "paid" },
    orderBy: { paidAt: "asc" },
    select: { id: true, amountCents: true, paidAt: true },
  });
  return charge
    ? {
        chargeId: charge.id,
        amountCents: charge.amountCents,
        paidAt: charge.paidAt,
      }
    : null;
}

/**
 * Rotina da indicação (cron). Idempotente e segura de repetir:
 *
 * 1. Cura de dados antigos: `PENDING` sem a organização ligada é ligada pela
 *    provisão, e quem já tem cobrança paga vira `ELIGIBLE` (o gancho do
 *    pagamento só cobre o que nasceu depois da 038.1).
 * 2. Aprova as `ELIGIBLE` cuja carência venceu (`approveAttribution`): emite o
 *    benefício uma vez (assentos, crédito ou comissão) ou cancela/recusa.
 *
 * Sem programa configurado a carência é 0 e o benefício é o legado (2 assentos
 * do Flow): o comportamento anterior continua valendo.
 */
export async function processConversions(
  db: PrismaClient,
  now: Date = new Date(),
  /** Injetáveis só para teste: o livro financeiro não se monta em fixture. */
  deps: {
    paidLookup?: (db: Db, organizationId: string) => Promise<PaidFacts | null>;
    chargeLookup?: ChargeLookup;
  } = {},
): Promise<{
  checked: number;
  converted: number;
  approved: number;
  canceled: number;
  rejected: number;
  /** Feature-047.2: comissões de mensalidades liberadas nesta rodada. */
  released: number;
}> {
  const paidLookup = deps.paidLookup ?? firstPaidCharge;
  const pending = await db.saasReferralAttribution.findMany({
    where: { status: "PENDING" },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  for (const attribution of pending) {
    try {
      let organizationId = attribution.organizationId;
      if (!organizationId) {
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
        organizationId = provision.organizationId;
        await linkAttributionToOrganization(db, {
          userId: attribution.referredUserId,
          organizationId,
        });
      }
      const paid = await paidLookup(db, organizationId);
      if (!paid) continue;
      const program = await getProgram(db, attribution.productKey ?? "");
      const eligibleAt = paid.paidAt ?? now;
      await db.saasReferralAttribution.updateMany({
        where: { id: attribution.id, status: "PENDING" },
        data: {
          status: "ELIGIBLE",
          eligibleAt,
          chargeId: paid.chargeId,
          validationEndsAt: new Date(
            eligibleAt.getTime() + program.validationDays * DAY_MS,
          ),
        },
      });
    } catch (error) {
      await logConversionFailure(attribution.id, error);
    }
  }

  const due = await db.saasReferralAttribution.findMany({
    where: {
      status: "ELIGIBLE",
      OR: [{ validationEndsAt: null }, { validationEndsAt: { lte: now } }],
    },
    orderBy: { createdAt: "asc" },
    take: 200,
    select: { id: true },
  });
  const counts = { approved: 0, canceled: 0, rejected: 0 };
  for (const row of due) {
    try {
      const outcome = await approveAttribution(
        db,
        row.id,
        now,
        deps.chargeLookup,
      );
      if (outcome === "approved") counts.approved += 1;
      else if (outcome === "canceled") counts.canceled += 1;
      else if (outcome === "rejected") counts.rejected += 1;
    } catch (error) {
      // Uma indicação com problema não trava as demais: fica ELIGIBLE e a
      // próxima rodada tenta de novo; a trilha guarda só o tipo do erro.
      await logConversionFailure(row.id, error);
    }
  }
  // Feature-047.2: libera as mensalidades seguintes cuja carência venceu.
  const released = await releaseAccruedCommissions(db, now);
  return {
    checked: pending.length + due.length,
    converted: counts.approved,
    ...counts,
    released,
  };
}

async function logConversionFailure(attributionId: string, error: unknown) {
  await logCommercialEvent({
    tenantId: ANNOUNCEMENT_OWNER.tenantId,
    space: ANNOUNCEMENT_OWNER.space,
    type: "saas.referral_conversion_failed",
    message: "Falha ao converter uma indicação.",
    metadata: {
      attributionId,
      reason: error instanceof Error ? error.name : "erro",
    },
  });
}
