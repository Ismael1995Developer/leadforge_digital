/**
 * Relatório das pesquisas NPS para o Master (Feature-054.2). O cálculo é o de
 * `npsScore` (promotor 9–10, neutro 7–8, detrator 0–6); só entra `kind = NPS`
 * (CSAT tem escala própria e não se mistura). O filtro por plano usa o RETRATO
 * gravado na resposta: o plano de hoje não reescreve o histórico, e resposta
 * antiga, sem plano gravado, aparece como "desconhecido".
 *
 * Comentário é texto do cliente: só o Master vê, e a exportação sai SEM
 * identificar organização nem pessoa, a menos que se peça.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { npsCategory, npsScore } from "./quarter";

type Db = PrismaClient | Prisma.TransactionClient;

export const UNKNOWN_PACKAGE = "desconhecido";
const MAX_ROWS = 20_000;
const DAY = 86_400_000;

export const reportQuerySchema = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    productKey: z.string().min(1).max(40).optional(),
    packageCode: z.string().min(1).max(30).optional(),
  })
  .strict();
export type ReportQuery = z.infer<typeof reportQuerySchema>;

export function resolvePeriod(q: ReportQuery, now: Date = new Date()) {
  const to = q.to ?? now;
  const from = q.from ?? new Date(to.getTime() - 365 * DAY);
  return { from, to };
}

function where(q: ReportQuery, now: Date): Prisma.SaasNpsResponseWhereInput {
  const { from, to } = resolvePeriod(q, now);
  return {
    kind: "NPS",
    createdAt: { gte: from, lte: to },
    ...(q.productKey ? { productKey: q.productKey } : {}),
    ...(q.packageCode
      ? q.packageCode === UNKNOWN_PACKAGE
        ? { packageCode: null }
        : { packageCode: q.packageCode }
      : {}),
  };
}

export interface NpsBucket {
  total: number;
  nps: number | null;
}
const bucket = (scores: number[]): NpsBucket => ({
  total: scores.length,
  nps: npsScore(scores),
});

export interface NpsReport {
  period: { from: string; to: string };
  total: number;
  /** -100 a 100, ou `null` sem respostas ("sem dados"). */
  nps: number | null;
  promoters: number;
  passives: number;
  detractors: number;
  monthly: Array<{ month: string } & NpsBucket>;
  byPackage: Array<{ packageCode: string } & NpsBucket>;
  byProduct: Array<{ productKey: string } & NpsBucket>;
  truncated: boolean;
}

function group<T>(items: T[], key: (i: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const i of items) {
    const k = key(i);
    m.set(k, [...(m.get(k) ?? []), i]);
  }
  return m;
}

export async function loadNpsReport(
  db: Db,
  q: ReportQuery,
  now: Date = new Date(),
): Promise<NpsReport> {
  const rows = await db.saasNpsResponse.findMany({
    where: where(q, now),
    select: {
      score: true,
      createdAt: true,
      packageCode: true,
      productKey: true,
    },
    orderBy: { createdAt: "asc" },
    take: MAX_ROWS,
  });
  const scores = rows.map((r) => r.score);
  const count = (c: ReturnType<typeof npsCategory>) =>
    scores.filter((s) => npsCategory(s) === c).length;
  const { from, to } = resolvePeriod(q, now);
  const bucketsOf = <K extends string>(
    keyName: K,
    key: (r: (typeof rows)[number]) => string,
  ) =>
    [...group(rows, key)].map(([k, list]) => ({
      [keyName]: k,
      ...bucket(list.map((r) => r.score)),
    }));
  return {
    period: { from: from.toISOString(), to: to.toISOString() },
    total: rows.length,
    nps: npsScore(scores),
    promoters: count("promoter"),
    passives: count("passive"),
    detractors: count("detractor"),
    monthly: (
      bucketsOf("month", (r) => r.createdAt.toISOString().slice(0, 7)) as Array<
        { month: string } & NpsBucket
      >
    ).sort((a, b) => a.month.localeCompare(b.month)),
    byPackage: bucketsOf(
      "packageCode",
      (r) => r.packageCode ?? UNKNOWN_PACKAGE,
    ) as Array<{ packageCode: string } & NpsBucket>,
    byProduct: bucketsOf(
      "productKey",
      (r) => r.productKey ?? "desconhecido",
    ) as Array<{ productKey: string } & NpsBucket>,
    truncated: rows.length >= MAX_ROWS,
  };
}

export interface CommentRow {
  id: string;
  score: number;
  category: "promoter" | "passive" | "detractor";
  comment: string;
  createdAt: string;
  productKey: string | null;
  packageCode: string | null;
  organizationName: string;
}

/** Comentários paginados (mais novos primeiro). Só o Master chama. */
export async function listComments(
  db: Db,
  q: ReportQuery,
  page: { skip: number; take: number },
  now: Date = new Date(),
): Promise<{ items: CommentRow[]; total: number }> {
  const w = { ...where(q, now), comment: { not: null } };
  const [rows, total] = await Promise.all([
    db.saasNpsResponse.findMany({
      where: w,
      orderBy: { createdAt: "desc" },
      skip: page.skip,
      take: Math.min(page.take, 50),
      select: {
        id: true,
        score: true,
        comment: true,
        createdAt: true,
        productKey: true,
        packageCode: true,
        organization: { select: { name: true } },
      },
    }),
    db.saasNpsResponse.count({ where: w }),
  ]);
  return {
    total,
    items: rows.map((r) => ({
      id: r.id,
      score: r.score,
      category: npsCategory(r.score),
      comment: r.comment ?? "",
      createdAt: r.createdAt.toISOString(),
      productKey: r.productKey,
      packageCode: r.packageCode,
      organizationName: r.organization.name,
    })),
  };
}

const CATEGORY_LABEL = {
  promoter: "Promotor",
  passive: "Neutro",
  detractor: "Detrator",
} as const;

/**
 * Tabela da exportação. Sem `identify`, não há organização nem pessoa: só data,
 * produto, plano, nota, categoria e comentário.
 */
export async function exportTable(
  db: Db,
  q: ReportQuery,
  identify: boolean,
  now: Date = new Date(),
): Promise<Array<Array<string | number>>> {
  const rows = await db.saasNpsResponse.findMany({
    where: where(q, now),
    orderBy: { createdAt: "asc" },
    take: MAX_ROWS,
    select: {
      createdAt: true,
      productKey: true,
      packageCode: true,
      trigger: true,
      score: true,
      comment: true,
      userId: true,
      organization: { select: { name: true } },
    },
  });
  const header = [
    "Data",
    "Produto",
    "Plano",
    "Gatilho",
    "Nota",
    "Categoria",
    "Comentário",
    ...(identify ? ["Organização", "Pessoa"] : []),
  ];
  return [
    header,
    ...rows.map((r) => [
      r.createdAt.toISOString().slice(0, 10),
      r.productKey ?? UNKNOWN_PACKAGE,
      r.packageCode ?? UNKNOWN_PACKAGE,
      r.trigger,
      r.score,
      CATEGORY_LABEL[npsCategory(r.score)],
      r.comment ?? "",
      ...(identify ? [r.organization.name, r.userId] : []),
    ]),
  ];
}

/* ---------------- configuração das pesquisas ---------------- */

export const surveyPatchSchema = z
  .object({
    question: z.string().trim().min(5).max(200).optional(),
    minDaysBetween: z.number().int().min(1).max(365).optional(),
    active: z.boolean().optional(),
  })
  .strict();

export async function listSurveys(db: Db) {
  return db.saasSurvey.findMany({
    where: { deletedAt: null },
    orderBy: [{ productKey: "asc" }, { trigger: "asc" }],
    select: {
      id: true,
      productKey: true,
      kind: true,
      trigger: true,
      question: true,
      minDaysBetween: true,
      active: true,
    },
  });
}

export async function updateSurvey(
  db: Db,
  id: string,
  patch: z.infer<typeof surveyPatchSchema>,
) {
  const found = await db.saasSurvey.findFirst({
    where: { id, deletedAt: null },
    select: { id: true },
  });
  if (!found) return null;
  return db.saasSurvey.update({ where: { id }, data: patch });
}
