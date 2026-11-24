/**
 * Regras e execução da recuperação (Feature-057.1/057.2). O canal é só INTERNO:
 * a mensagem vai para a central de notificações do cliente (053). Nenhum
 * e-mail, WhatsApp ou Telegram sai daqui, e a mensagem NUNCA condiciona nem
 * esconde o cancelamento (ele continua no mesmo lugar, na área do titular).
 *
 * O job `saas-recuperacao` é idempotente: cada tentativa tem chave única
 * (regra × organização × episódio × número), então rodar duas vezes não
 * duplica. Quem regulariza deixa de ser detectado e as tentativas do episódio
 * viram `RECOVERED`; a receita recuperada é calculada a partir das cobranças
 * pagas depois disso (`report.ts`).
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { parseLegisproFacts } from "@backend/lib/saas-legispro-bridge/facts";
import { PAID_STATUSES } from "@backend/lib/saas-billing/state-machine";
import { sendClientEmail } from "@backend/lib/saas-client-notifications/client-email";
import { notifyOrganization } from "@backend/lib/saas-client-notifications/notify";
import {
  ABANDON_AFTER_DAYS,
  ABANDON_IDLE_DAYS,
} from "@backend/lib/saas-onboarding/admin";
import { cleanText } from "@backend/lib/saas-help/validation";
import {
  RECOVERY_REASONS,
  detectReasons,
  nextAttempt,
  type RecoveryFacts,
  type RecoveryReason,
} from "./detect";

type Db = PrismaClient | Prisma.TransactionClient;
const DAY_MS = 24 * 60 * 60 * 1000;
const PRODUCTS = ["leadforge_flow", "erp_juridico"] as const;

const text = (max: number, min = 1) =>
  z.string().transform(cleanText).pipe(z.string().min(min).max(max));

// Campos SEM padrão: a edição parcial não pode preencher o que não veio (em Zod 4
// `.partial()` mantém os padrões e zeraria a configuração ao pausar a regra).
const ruleShape = {
  productKey: z.enum(PRODUCTS),
  reason: z.enum(RECOVERY_REASONS),
  /** Central apenas, ou central + e-mail ao titular (autorizado em 2026-11-24). */
  channel: z.enum(["INTERNAL", "INTERNAL_EMAIL"]),
  delayDays: z.number().int().min(0).max(90),
  maxAttempts: z.number().int().min(1).max(5),
  intervalDays: z.number().int().min(1).max(60),
  title: text(120),
  body: text(500),
  couponCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{3,40}$/)
    .nullable()
    .optional(),
};

export const ruleCreateSchema = z
  .object({
    ...ruleShape,
    channel: ruleShape.channel.default("INTERNAL"),
    delayDays: ruleShape.delayDays.default(0),
    maxAttempts: ruleShape.maxAttempts.default(1),
    intervalDays: ruleShape.intervalDays.default(7),
  })
  .strict();
export const ruleUpdateSchema = z
  .object(ruleShape)
  .omit({ productKey: true, reason: true })
  .partial()
  .extend({ active: z.boolean().optional() })
  .strict();

export interface RuleDTO {
  id: string;
  productKey: string;
  reason: RecoveryReason;
  delayDays: number;
  maxAttempts: number;
  intervalDays: number;
  channel: string;
  title: string;
  body: string;
  couponCode: string | null;
  active: boolean;
}

const toDto = (r: Prisma.SaasRecoveryRuleGetPayload<object>): RuleDTO => ({
  id: r.id,
  productKey: r.productKey,
  reason: r.reason as RecoveryReason,
  delayDays: r.delayDays,
  maxAttempts: r.maxAttempts,
  intervalDays: r.intervalDays,
  title: r.title,
  body: r.body,
  couponCode: r.couponCode,
  channel: r.channel,
  active: r.active,
});

/** O cupom precisa existir, estar ativo, dentro da validade e servir ao produto. */
async function assertCouponUsable(
  db: Db,
  code: string,
  productKey: string,
  reason: string,
  now: Date,
) {
  const c = await db.saasCoupon.findFirst({
    where: { code, deletedAt: null },
  });
  const ok =
    c &&
    c.status === "ACTIVE" &&
    (!c.validFrom || c.validFrom <= now) &&
    (!c.validUntil || c.validUntil > now) &&
    (c.usageLimit === null || c.usageCount < c.usageLimit) &&
    (c.products.length === 0 || c.products.includes(productKey));
  if (!ok) {
    throw new BadRequestError(
      "cupom inexistente, inativo, vencido ou de outro produto",
    );
  }
  // Remarketing: o cupom é criado na aba Cupons já ligado ao motivo.
  if (c.remarketingReason !== reason) {
    throw new BadRequestError(
      "este cupom não está marcado como remarketing para este motivo",
    );
  }
}

/** Cupons de remarketing disponíveis (ativos e marcados com um motivo). */
export interface RemarketingCouponDTO {
  code: string;
  reason: RecoveryReason;
  products: string[];
}

export async function listRemarketingCoupons(
  db: Db,
): Promise<RemarketingCouponDTO[]> {
  const rows = await db.saasCoupon.findMany({
    where: {
      deletedAt: null,
      status: "ACTIVE",
      remarketingReason: { not: null },
    },
    orderBy: { code: "asc" },
    take: 200,
    select: { code: true, remarketingReason: true, products: true },
  });
  return rows.map((r) => ({
    code: r.code,
    reason: r.remarketingReason as RecoveryReason,
    products: r.products,
  }));
}

export async function listRules(db: Db): Promise<RuleDTO[]> {
  const rows = await db.saasRecoveryRule.findMany({
    where: { deletedAt: null },
    orderBy: [{ productKey: "asc" }, { reason: "asc" }],
  });
  return rows.map(toDto);
}

export async function createRule(
  db: Db,
  input: z.infer<typeof ruleCreateSchema>,
  userId: string,
  now: Date = new Date(),
): Promise<{ id: string }> {
  if (input.couponCode) {
    await assertCouponUsable(
      db,
      input.couponCode,
      input.productKey,
      input.reason,
      now,
    );
  }
  const dup = await db.saasRecoveryRule.findFirst({
    where: { productKey: input.productKey, reason: input.reason },
    select: { id: true, deletedAt: true },
  });
  if (dup && !dup.deletedAt) {
    throw new BadRequestError("já existe regra para este produto e motivo");
  }
  if (dup) {
    // Regra excluída antes: a linha (e o histórico de mensagens preso a ela) é
    // reaproveitada, porque (produto, motivo) é único.
    return db.saasRecoveryRule.update({
      where: { id: dup.id },
      data: {
        ...input,
        couponCode: input.couponCode ?? null,
        createdById: userId,
        deletedAt: null,
      },
      select: { id: true },
    });
  }
  return db.saasRecoveryRule.create({
    data: {
      ...input,
      couponCode: input.couponCode ?? null,
      createdById: userId,
    },
    select: { id: true },
  });
}

export async function updateRule(
  db: Db,
  id: string,
  patch: z.infer<typeof ruleUpdateSchema>,
  now: Date = new Date(),
): Promise<void> {
  const cur = await db.saasRecoveryRule.findFirst({
    where: { id, deletedAt: null },
  });
  if (!cur) throw new NotFoundError("regra inexistente");
  if (patch.couponCode) {
    await assertCouponUsable(
      db,
      patch.couponCode,
      cur.productKey,
      cur.reason,
      now,
    );
  }
  await db.saasRecoveryRule.update({
    where: { id },
    data: {
      ...patch,
      ...(patch.couponCode === undefined
        ? {}
        : { couponCode: patch.couponCode ?? null }),
    },
  });
}

/**
 * Exclui a regra (exclusão lógica): some da lista e deixa de enviar, mas as
 * mensagens já enviadas continuam no histórico e nos indicadores.
 */
export async function deleteRule(
  db: Db,
  id: string,
  now: Date = new Date(),
): Promise<void> {
  const cur = await db.saasRecoveryRule.findFirst({
    where: { id, deletedAt: null },
    select: { id: true },
  });
  if (!cur) throw new NotFoundError("regra inexistente");
  await db.saasRecoveryRule.update({
    where: { id },
    data: { deletedAt: now, active: false },
  });
}

/* ------------------------------ fatos ------------------------------ */

interface Binding {
  organizationId: string;
  productKey: string;
  boundSince: Date;
}

/** Fatos por organização × produto, em lote (poucas consultas, nenhuma por linha). */
async function loadFacts(
  db: Db,
  productKeys: readonly string[],
  now: Date,
): Promise<Array<{ binding: Binding; facts: RecoveryFacts }>> {
  const bindings = await db.saasOrganizationProduct.findMany({
    where: { product: { key: { in: [...productKeys] } } },
    orderBy: { createdAt: "asc" },
    take: 1000,
    select: {
      organizationId: true,
      createdAt: true,
      product: { select: { key: true } },
    },
  });
  if (bindings.length === 0) return [];
  const orgIds = [...new Set(bindings.map((b) => b.organizationId))];
  const key = (org: string, product: string) => `${org}|${product}`;

  const [
    subs,
    overdue,
    paidCharges,
    grants,
    exemptions,
    events,
    snapshots,
    steps,
    progress,
  ] = await Promise.all([
    db.saasSubscription.findMany({
      where: { organizationId: { in: orgIds } },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        organizationId: true,
        status: true,
        suspensionReason: true,
        currentPeriodEnd: true,
        product: { select: { key: true } },
      },
    }),
    db.saasCharge.findMany({
      where: {
        organizationId: { in: orgIds },
        status: "open",
        dueAt: { lt: now },
      },
      select: {
        organizationId: true,
        dueAt: true,
        subscription: { select: { product: { select: { key: true } } } },
      },
    }),
    db.saasCharge.groupBy({
      by: ["organizationId"],
      where: { organizationId: { in: orgIds }, paidAt: { not: null } },
      _count: { _all: true },
    }),
    db.saasPromotionGrant.findMany({
      where: { organizationId: { in: orgIds } },
      orderBy: { endsAt: "desc" },
      select: {
        organizationId: true,
        endsAt: true,
        startsAt: true,
        product: { select: { key: true } },
      },
    }),
    db.saasPackageAssignment.findMany({
      where: {
        organizationId: { in: orgIds },
        simulated: true,
        standing: "active",
        OR: [{ periodEndsAt: null }, { periodEndsAt: { gt: now } }],
      },
      select: { organizationId: true, product: { select: { key: true } } },
    }),
    db.saasBillingEvent.findMany({
      where: {
        type: "cancel_requested",
        subscription: { organizationId: { in: orgIds } },
      },
      orderBy: { createdAt: "desc" },
      select: { subscriptionId: true, createdAt: true },
    }),
    db.saasProductUsageSnapshot.findMany({
      where: { organizationId: { in: orgIds }, productKey: "erp_juridico" },
      select: { organizationId: true, facts: true },
    }),
    db.saasOnboardingStep.groupBy({
      by: ["productKey"],
      where: { active: true, deletedAt: null },
      _count: { _all: true },
    }),
    db.saasOnboardingProgress.findMany({
      where: { organizationId: { in: orgIds }, firstDoneAt: { not: null } },
      select: {
        organizationId: true,
        firstDoneAt: true,
        step: { select: { productKey: true } },
      },
    }),
  ]);

  const latestSub = new Map<string, (typeof subs)[number]>();
  for (const s of subs) {
    const k = key(s.organizationId, s.product.key);
    if (!latestSub.has(k)) latestSub.set(k, s);
  }
  const everPaid = new Set(
    paidCharges.filter((c) => c._count._all > 0).map((c) => c.organizationId),
  );
  const overdueSince = new Map<string, Date>();
  for (const c of overdue) {
    const k = key(c.organizationId, c.subscription.product.key);
    const cur = overdueSince.get(k);
    if (!cur || c.dueAt < cur) overdueSince.set(k, c.dueAt);
  }
  const trialEnd = new Map<string, { endsAt: Date; active: boolean }>();
  for (const g of grants) {
    const k = key(g.organizationId, g.product.key);
    if (!trialEnd.has(k)) {
      trialEnd.set(k, {
        endsAt: g.endsAt,
        active: g.startsAt <= now && g.endsAt > now,
      });
    }
  }
  const exempt = new Set(
    exemptions.map((e) => key(e.organizationId, e.product.key)),
  );
  const cancelAt = new Map<string, Date>();
  for (const e of events) {
    if (e.subscriptionId && !cancelAt.has(e.subscriptionId)) {
      cancelAt.set(e.subscriptionId, e.createdAt);
    }
  }
  const lastLogin = new Map<string, Date | null>();
  for (const sn of snapshots) {
    const f = parseLegisproFacts(sn.facts);
    if (f)
      lastLogin.set(
        sn.organizationId,
        f.lastLoginAt ? new Date(f.lastLoginAt) : null,
      );
  }
  const stepCount = new Map(steps.map((s) => [s.productKey, s._count._all]));
  const doneBy = new Map<string, { count: number; last: Date }>();
  for (const p of progress) {
    const k = key(p.organizationId, p.step.productKey);
    const cur = doneBy.get(k) ?? { count: 0, last: new Date(0) };
    cur.count += 1;
    if (p.firstDoneAt && p.firstDoneAt > cur.last) cur.last = p.firstDoneAt;
    doneBy.set(k, cur);
  }

  return bindings.map((b) => {
    const k = key(b.organizationId, b.product.key);
    const sub = latestSub.get(k);
    const hasLivePaid = Boolean(
      sub && (PAID_STATUSES as readonly string[]).includes(sub.status),
    );
    const late =
      sub &&
      (sub.status === "past_due" ||
        sub.status === "read_only" ||
        (sub.status === "suspended" && sub.suspensionReason === "delinquency"));
    const trial = trialEnd.get(k);
    const total = stepCount.get(b.product.key) ?? 0;
    const done = doneBy.get(k);
    const idleSince = done?.last.getTime() ?? b.createdAt.getTime();
    const abandoned =
      total > 0 &&
      (done?.count ?? 0) < total &&
      now.getTime() - b.createdAt.getTime() > ABANDON_AFTER_DAYS * DAY_MS &&
      now.getTime() - Math.max(idleSince, b.createdAt.getTime()) >
        ABANDON_IDLE_DAYS * DAY_MS;
    const login =
      b.product.key === "erp_juridico" && lastLogin.has(b.organizationId);
    return {
      binding: {
        organizationId: b.organizationId,
        productKey: b.product.key,
        boundSince: b.createdAt,
      },
      facts: {
        now,
        productKey: b.product.key,
        exempt: exempt.has(k),
        hasLivePaid,
        everPaid: everPaid.has(b.organizationId),
        trialEndsAt: trial?.endsAt ?? null,
        paymentOverdueSince:
          overdueSince.get(k) ??
          (late ? (sub?.currentPeriodEnd ?? null) : null),
        cancelRequestedAt:
          sub?.status === "cancel_at_period_end"
            ? (cancelAt.get(sub.id) ?? null)
            : null,
        loginKnown: login,
        lastLoginAt: login ? (lastLogin.get(b.organizationId) ?? null) : null,
        boundSince: b.createdAt,
        onboardingAbandoned: abandoned,
        inUse: Boolean(trial?.active) || hasLivePaid,
      },
    };
  });
}

/* ------------------------------ execução ------------------------------ */

const CATEGORY: Record<RecoveryReason, "FINANCIAL" | "SYSTEM"> = {
  TRIAL_ENDING: "FINANCIAL",
  TRIAL_ENDED: "FINANCIAL",
  PAYMENT_PENDING: "FINANCIAL",
  CANCELED: "FINANCIAL",
  // Só assuntos de conta aparecem no sino do LegisPro (decisão do dono).
  INACTIVE: "SYSTEM",
  ONBOARDING_ABANDONED: "SYSTEM",
};

/** Texto da mensagem: o da regra, mais o cupom (só código, sem link nem valor). */
export function messageBody(body: string, couponCode: string | null): string {
  return couponCode
    ? `${body} Use o cupom ${couponCode} ao contratar.`.slice(0, 500)
    : body;
}

export interface RecoveryRun {
  evaluated: number;
  sent: number;
  recovered: number;
}

export async function runRecovery(
  db: PrismaClient,
  now: Date = new Date(),
): Promise<RecoveryRun> {
  const rules = await db.saasRecoveryRule.findMany({
    where: { active: true, deletedAt: null },
  });
  const result: RecoveryRun = { evaluated: 0, sent: 0, recovered: 0 };
  if (rules.length === 0) return result;
  const loaded = await loadFacts(
    db,
    [...new Set(rules.map((r) => r.productKey))],
    now,
  );
  const orgIds = [...new Set(loaded.map((l) => l.binding.organizationId))];
  const attempts = await db.saasRecoveryAttempt.findMany({
    where: { organizationId: { in: orgIds } },
  });

  for (const { binding, facts } of loaded) {
    result.evaluated += 1;
    const detected = detectReasons(facts);
    for (const d of detected) {
      const rule = rules.find(
        (r) => r.productKey === binding.productKey && r.reason === d.reason,
      );
      if (!rule) continue;
      const sent = attempts.filter(
        (a) =>
          a.ruleId === rule.id &&
          a.organizationId === binding.organizationId &&
          a.episodeKey === d.episodeKey,
      );
      const n = nextAttempt({
        now,
        startedAt: d.startedAt,
        delayDays: rule.delayDays,
        maxAttempts: rule.maxAttempts,
        intervalDays: rule.intervalDays,
        sent,
      });
      if (!n) continue;
      const dedupKey = `rec:${rule.id}:${binding.organizationId}:${d.episodeKey}:${n}`;
      const created = await db.saasRecoveryAttempt.createMany({
        data: [
          {
            ruleId: rule.id,
            organizationId: binding.organizationId,
            productKey: binding.productKey,
            reason: d.reason,
            episodeKey: d.episodeKey,
            attemptNumber: n,
            dedupKey,
            sentAt: now,
          },
        ],
        skipDuplicates: true,
      });
      if (created.count === 0) continue;
      result.sent += 1;
      // Canal interno: aviso na central do cliente (nunca lança, idempotente).
      await notifyOrganization(db, {
        organizationId: binding.organizationId,
        productKey: binding.productKey as "leadforge_flow" | "erp_juridico",
        category: CATEGORY[d.reason],
        title: rule.title,
        body: messageBody(rule.body, rule.couponCode),
        dedupKey,
      });
      // Canal com e-mail (autorizado): o titular também recebe por e-mail.
      if (rule.channel === "INTERNAL_EMAIL") {
        await sendClientEmail(db, {
          organizationId: binding.organizationId,
          productKey: binding.productKey,
          title: rule.title,
          body: messageBody(rule.body, rule.couponCode),
        });
      }
    }

    // Regularizou: as tentativas SENT do episódio viram RECOVERED.
    const detectedKeys = new Set(detected.map((d) => d.episodeKey));
    const open = attempts.filter(
      (a) =>
        a.organizationId === binding.organizationId &&
        a.productKey === binding.productKey &&
        a.status === "SENT" &&
        !detectedKeys.has(a.episodeKey) &&
        recovered(a.reason as RecoveryReason, facts, a.sentAt),
    );
    if (open.length > 0) {
      const done = await db.saasRecoveryAttempt.updateMany({
        where: { id: { in: open.map((a) => a.id) }, status: "SENT" },
        data: { status: "RECOVERED", recoveredAt: now },
      });
      result.recovered += done.count;
    }
  }
  return result;
}

/**
 * O episódio terminou por REGULARIZAÇÃO (e não só porque o prazo passou)?
 * Sem isso, um teste vencido há 31 dias contaria como "recuperado".
 */
export function recovered(
  reason: RecoveryReason,
  f: RecoveryFacts,
  sentAt: Date,
): boolean {
  switch (reason) {
    case "TRIAL_ENDING":
    case "TRIAL_ENDED":
      return f.hasLivePaid;
    case "PAYMENT_PENDING":
      return f.hasLivePaid && !f.paymentOverdueSince;
    case "CANCELED":
      return f.hasLivePaid && !f.cancelRequestedAt;
    case "INACTIVE":
      return f.lastLoginAt !== null && f.lastLoginAt >= sentAt;
    case "ONBOARDING_ABANDONED":
      return !f.onboardingAbandoned;
  }
}
