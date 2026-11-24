/**
 * Onboarding configurável (Feature-052.2/052.4): os passos vêm de
 * `SaasOnboardingStep` e cada um se conclui por um FATO do servidor
 * (`facts.ts`). Flow: fatos medidos no tenant. LegisPro: foto de uso lida pela
 * ponte (`SaasProductUsageSnapshot`). Sem passo configurado, o Flow cai no
 * checklist fixo de antes; o LegisPro simplesmente não mostra o cartão.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import {
  parseLegisproFacts,
  type LegisproFacts,
} from "@backend/lib/saas-legispro-bridge/facts";
import {
  buildChecklist,
  loadOnboardingFacts,
  type OnboardingDTO,
} from "./checklist";
import { isFactDone, isLegisproFactDone } from "./facts";

type Db = PrismaClient | Prisma.TransactionClient;

export const FLOW_PRODUCT = "leadforge_flow";
export const LEGISPRO_PRODUCT = "erp_juridico";
export const SNOOZE_DAYS = 3;
const DAY = 86_400_000;

/** Regra pura: maior adiamento ainda no futuro entre os passos pendentes. */
export function activeSnooze(
  rows: { snoozedUntil: Date | null; done: boolean }[],
  now: Date,
): string | null {
  let best: Date | null = null;
  for (const r of rows) {
    if (r.done || !r.snoozedUntil || r.snoozedUntil <= now) continue;
    if (!best || r.snoozedUntil > best) best = r.snoozedUntil;
  }
  return best ? best.toISOString() : null;
}

async function organizationOf(db: Db, tenantId: string) {
  return db.saasOrganization.findUnique({
    where: { tenantId },
    select: { id: true },
  });
}

function loadSteps(db: Db, productKey: string) {
  return db.saasOnboardingStep.findMany({
    where: { productKey, active: true, deletedAt: null },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { id: true, title: true, href: true, factKey: true },
  });
}

type Step = Awaited<ReturnType<typeof loadSteps>>[number];

/** Avalia os passos, grava a 1ª conclusão (métrica) e monta o DTO. */
async function evaluate(
  db: Db,
  organizationId: string | null,
  steps: Step[],
  isDone: (factKey: string) => boolean,
  now: Date,
): Promise<OnboardingDTO> {
  const progress = organizationId
    ? await db.saasOnboardingProgress.findMany({
        where: {
          organizationId,
          stepId: { in: steps.map((s) => s.id) },
        },
        select: { stepId: true, firstDoneAt: true, snoozedUntil: true },
      })
    : [];
  const byStep = new Map(progress.map((p) => [p.stepId, p]));

  const out = steps.map((s) => ({
    key: s.id,
    label: s.title,
    href: s.href,
    done: isDone(s.factKey),
  }));

  // Métrica de conclusão: grava a PRIMEIRA vez que o fato foi visto verdadeiro.
  // Efeito secundário: falha aqui nunca derruba a leitura.
  if (organizationId) {
    const fresh = steps.filter(
      (s, i) => out[i]!.done && !byStep.get(s.id)?.firstDoneAt,
    );
    try {
      for (const s of fresh) {
        await db.saasOnboardingProgress.upsert({
          where: {
            organizationId_stepId: { organizationId, stepId: s.id },
          },
          create: { organizationId, stepId: s.id, firstDoneAt: now },
          update: { firstDoneAt: now },
        });
      }
    } catch {
      // métrica é secundária
    }
  }

  const done = out.filter((s) => s.done).length;
  return {
    steps: out,
    done,
    total: out.length,
    complete: out.length > 0 && done === out.length,
    snoozedUntil: activeSnooze(
      steps.map((s, i) => ({
        snoozedUntil: byStep.get(s.id)?.snoozedUntil ?? null,
        done: out[i]!.done,
      })),
      now,
    ),
  };
}

export async function loadConfiguredOnboarding(
  db: Db,
  tenantId: string,
  now: Date = new Date(),
): Promise<OnboardingDTO> {
  const [steps, facts, org] = await Promise.all([
    loadSteps(db, FLOW_PRODUCT),
    loadOnboardingFacts(db, tenantId),
    organizationOf(db, tenantId),
  ]);
  if (steps.length === 0) return buildChecklist(facts);
  return evaluate(
    db,
    org?.id ?? null,
    steps,
    (factKey) => isFactDone(factKey, facts),
    now,
  );
}

const NONE: OnboardingDTO = {
  steps: [],
  done: 0,
  total: 0,
  complete: false,
  snoozedUntil: null,
};

/**
 * Onboarding do LegisPro para o escritório da organização (Feature-052.4).
 * Sem foto de uso (LegisPro antigo, ponte fora do ar) ou sem passos o cartão
 * não aparece: nada é inventado nem marcado como pendente por falta de dado.
 */
export async function loadLegisproOnboarding(
  db: Db,
  organizationId: string,
  now: Date = new Date(),
): Promise<OnboardingDTO> {
  const [steps, snapshot] = await Promise.all([
    loadSteps(db, LEGISPRO_PRODUCT),
    db.saasProductUsageSnapshot.findUnique({
      where: {
        organizationId_productKey: {
          organizationId,
          productKey: LEGISPRO_PRODUCT,
        },
      },
      select: { facts: true },
    }),
  ]);
  const facts: LegisproFacts | null = snapshot
    ? parseLegisproFacts(snapshot.facts)
    : null;
  if (steps.length === 0 || !facts) return NONE;
  return evaluate(
    db,
    organizationId,
    steps,
    (factKey) => isLegisproFactDone(factKey, facts),
    now,
  );
}

/** "Continuar depois": esconde o cartão por alguns dias. Idempotente. */
export async function snoozeOnboardingFor(
  db: Db,
  organizationId: string,
  productKey: string,
  now: Date = new Date(),
  days: number = SNOOZE_DAYS,
): Promise<{ snoozedUntil: string | null }> {
  const until = new Date(now.getTime() + days * DAY);
  const steps = await db.saasOnboardingStep.findMany({
    where: { productKey, active: true, deletedAt: null },
    select: { id: true },
  });
  for (const s of steps) {
    await db.saasOnboardingProgress.upsert({
      where: { organizationId_stepId: { organizationId, stepId: s.id } },
      create: { organizationId, stepId: s.id, snoozedUntil: until },
      update: { snoozedUntil: until },
    });
  }
  return { snoozedUntil: steps.length > 0 ? until.toISOString() : null };
}

/** Flow: a organização sai do tenant da sessão. */
export async function snoozeOnboarding(
  db: Db,
  tenantId: string,
  now: Date = new Date(),
  days: number = SNOOZE_DAYS,
): Promise<{ snoozedUntil: string | null }> {
  const org = await organizationOf(db, tenantId);
  if (!org) return { snoozedUntil: null };
  return snoozeOnboardingFor(db, org.id, FLOW_PRODUCT, now, days);
}
