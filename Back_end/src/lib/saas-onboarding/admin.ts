/**
 * Gestão dos passos de onboarding (Feature-052.3), só Master. Cada passo se
 * conclui por um fato do catálogo fechado (`facts.ts`); o texto é puro e o link
 * só pode ser caminho interno ou https. Métricas de conclusão e abandono saem
 * do progresso gravado (`firstDoneAt`), nunca de contagem do navegador.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { cleanText } from "@backend/lib/saas-help/validation";
import { FACT_CATALOG, isKnownFact } from "./facts";

type Db = PrismaClient | Prisma.TransactionClient;

const DAY = 86_400_000;
/** Organização com mais de N dias e sem passo novo nos últimos 7 = abandono. */
export const ABANDON_AFTER_DAYS = 14;
export const ABANDON_IDLE_DAYS = 7;

const text = (max: number) =>
  z.string().transform(cleanText).pipe(z.string().min(1).max(max));

/** Caminho interno ("/flow/…", sem "//" nem "\") ou https sem credenciais. */
export function isSafeHref(value: string): boolean {
  if (value.length > 300 || /[\s\u0000-\u001F\\]/.test(value)) return false;
  if (value.startsWith("/")) return !value.startsWith("//");
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password;
  } catch {
    return false;
  }
}

const href = z.string().refine(isSafeHref, { message: "link inválido" });

export const stepCreateSchema = z
  .object({
    productKey: z.string().refine((k) => k in FACT_CATALOG, "produto inválido"),
    title: text(120),
    description: text(500).nullable().optional(),
    href,
    factKey: z.string().max(60),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!isKnownFact(v.productKey, v.factKey)) {
      ctx.addIssue({
        code: "custom",
        message: "fato inválido",
        path: ["factKey"],
      });
    }
  });

export const stepUpdateSchema = z
  .object({
    title: text(120).optional(),
    description: text(500).nullable().optional(),
    href: href.optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const stepOrderSchema = z
  .object({
    productKey: z.string().refine((k) => k in FACT_CATALOG),
    ids: z.array(z.string().min(1).max(40)).min(1).max(50),
  })
  .strict();

export interface AdminStepDTO {
  id: string;
  productKey: string;
  sortOrder: number;
  title: string;
  description: string | null;
  href: string;
  factKey: string;
  active: boolean;
}

const SELECT = {
  id: true,
  productKey: true,
  sortOrder: true,
  title: true,
  description: true,
  href: true,
  factKey: true,
  active: true,
} as const;

export async function listAdminSteps(db: Db): Promise<AdminStepDTO[]> {
  return db.saasOnboardingStep.findMany({
    where: { deletedAt: null },
    orderBy: [
      { productKey: "asc" },
      { sortOrder: "asc" },
      { createdAt: "asc" },
    ],
    select: SELECT,
  });
}

export async function createStep(
  db: Db,
  input: z.infer<typeof stepCreateSchema>,
): Promise<AdminStepDTO> {
  const clash = await db.saasOnboardingStep.findFirst({
    where: { productKey: input.productKey, factKey: input.factKey },
    select: { id: true, deletedAt: true },
  });
  if (clash && !clash.deletedAt) {
    throw new BadRequestError("já existe um passo para este fato");
  }
  const last = await db.saasOnboardingStep.aggregate({
    where: { productKey: input.productKey, deletedAt: null },
    _max: { sortOrder: true },
  });
  const data = {
    title: input.title,
    description: input.description ?? null,
    href: input.href,
    sortOrder: (last._max.sortOrder ?? 0) + 10,
    active: true,
    deletedAt: null,
  };
  // Passo apagado antes volta pelo mesmo registro (a chave única é produto + fato).
  if (clash) {
    return db.saasOnboardingStep.update({
      where: { id: clash.id },
      data,
      select: SELECT,
    });
  }
  return db.saasOnboardingStep.create({
    data: { productKey: input.productKey, factKey: input.factKey, ...data },
    select: SELECT,
  });
}

export async function updateStep(
  db: Db,
  id: string,
  input: z.infer<typeof stepUpdateSchema>,
): Promise<AdminStepDTO> {
  const found = await db.saasOnboardingStep.findFirst({
    where: { id, deletedAt: null },
    select: { id: true },
  });
  if (!found) throw new NotFoundError("passo inexistente");
  return db.saasOnboardingStep.update({
    where: { id },
    data: input,
    select: SELECT,
  });
}

/** Apaga de forma lógica: o progresso gravado continua valendo para métricas. */
export async function deleteStep(db: Db, id: string): Promise<void> {
  const r = await db.saasOnboardingStep.updateMany({
    where: { id, deletedAt: null },
    data: { deletedAt: new Date(), active: false },
  });
  if (r.count === 0) throw new NotFoundError("passo inexistente");
}

/** Define a ordem; a lista precisa ser exatamente os passos vivos do produto. */
export async function reorderSteps(
  db: PrismaClient,
  productKey: string,
  ids: string[],
): Promise<void> {
  const live = await db.saasOnboardingStep.findMany({
    where: { productKey, deletedAt: null },
    select: { id: true },
  });
  const same =
    new Set(ids).size === ids.length &&
    ids.length === live.length &&
    live.every((s) => ids.includes(s.id));
  if (!same) throw new BadRequestError("ordem inválida");
  await db.$transaction(
    ids.map((id, i) =>
      db.saasOnboardingStep.update({
        where: { id },
        data: { sortOrder: (i + 1) * 10 },
      }),
    ),
  );
}

export interface StepMetric {
  stepId: string;
  title: string;
  done: number;
  rate: number | null;
}

export interface OnboardingMetrics {
  organizations: number;
  completed: number;
  abandoned: number;
  steps: StepMetric[];
}

export interface MetricsInput {
  orgs: { id: string; createdAt: Date }[];
  steps: { id: string; title: string }[];
  progress: {
    organizationId: string;
    stepId: string;
    firstDoneAt: Date | null;
  }[];
  now: Date;
}

/** Regra pura. Concluída = todos os passos ativos já vistos feitos. */
export function computeMetrics(i: MetricsInput): OnboardingMetrics {
  const stepIds = new Set(i.steps.map((s) => s.id));
  const byOrg = new Map<string, Date[]>();
  const perStep = new Map<string, number>();
  for (const p of i.progress) {
    if (!p.firstDoneAt || !stepIds.has(p.stepId)) continue;
    perStep.set(p.stepId, (perStep.get(p.stepId) ?? 0) + 1);
    const list = byOrg.get(p.organizationId) ?? [];
    list.push(p.firstDoneAt);
    byOrg.set(p.organizationId, list);
  }
  let completed = 0;
  let abandoned = 0;
  for (const o of i.orgs) {
    const dates = byOrg.get(o.id) ?? [];
    if (i.steps.length > 0 && dates.length >= i.steps.length) {
      completed += 1;
      continue;
    }
    const idleSince = i.now.getTime() - ABANDON_IDLE_DAYS * DAY;
    const old =
      i.now.getTime() - o.createdAt.getTime() > ABANDON_AFTER_DAYS * DAY;
    const recent = dates.some((d) => d.getTime() >= idleSince);
    if (old && !recent) abandoned += 1;
  }
  const total = i.orgs.length;
  return {
    organizations: total,
    completed,
    abandoned,
    steps: i.steps.map((s) => ({
      stepId: s.id,
      title: s.title,
      done: perStep.get(s.id) ?? 0,
      rate:
        total > 0 ? Math.round(((perStep.get(s.id) ?? 0) / total) * 100) : null,
    })),
  };
}

export async function loadMetrics(
  db: Db,
  productKey: string,
  now: Date = new Date(),
): Promise<OnboardingMetrics> {
  const steps = await db.saasOnboardingStep.findMany({
    where: { productKey, active: true, deletedAt: null },
    orderBy: { sortOrder: "asc" },
    select: { id: true, title: true },
  });
  const orgs = await db.saasOrganization.findMany({
    where: { products: { some: { product: { key: productKey } } } },
    select: { id: true, createdAt: true },
  });
  const progress =
    steps.length > 0 && orgs.length > 0
      ? await db.saasOnboardingProgress.findMany({
          where: {
            organizationId: { in: orgs.map((o) => o.id) },
            stepId: { in: steps.map((s) => s.id) },
          },
          select: { organizationId: true, stepId: true, firstDoneAt: true },
        })
      : [];
  return computeMetrics({ orgs, steps, progress, now });
}
