/**
 * Pesquisas NPS/CSAT do cliente (Feature-054). A organização vem do slug da
 * ponte (ou da sessão), nunca do corpo; a pessoa é `lf:<id>` ou `lp:<id>`
 * (gravada em `SaasNpsResponse.userId`, que não tem chave estrangeira).
 *
 * O servidor decide se a pesquisa está devida e REPETE essa decisão ao receber
 * a resposta: nota fora de hora, de outro produto ou duplicada não grava.
 * Resposta nunca é editada. O produto e o plano ficam gravados no momento da
 * resposta, para o histórico não mudar quando o plano mudar.
 */

import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { AuthorizedOrganizationScope } from "@backend/lib/saas-catalog/scope";
import type { SaasProductKey } from "@backend/lib/saas-catalog/types";
import { cleanText } from "@backend/lib/saas-help/validation";
import { loadLegisproOnboarding } from "@backend/lib/saas-onboarding/configured";
import {
  isValidScore,
  pickDueSurvey,
  type PersonFacts,
  type SurveyKind,
  type SurveyTrigger,
} from "./eligibility";

type Db = PrismaClient | Prisma.TransactionClient;

const DAY = 86_400_000;

export interface DueSurveyDTO {
  surveyId: string;
  kind: SurveyKind;
  question: string;
  periodKey: string;
}

export const answerSchema = z
  .object({
    surveyId: z.string().min(1).max(40),
    periodKey: z.string().min(1).max(40),
    score: z.number().int().min(0).max(10),
    comment: z
      .string()
      .transform(cleanText)
      .pipe(z.string().max(500))
      .optional(),
  })
  .strict();

async function personFacts(
  db: Db,
  input: {
    organizationId: string;
    productKey: string;
    subjectKey: string;
    now: Date;
  },
): Promise<PersonFacts> {
  const [binding, responses, onboarding, support] = await Promise.all([
    db.saasOrganizationProduct.findFirst({
      where: {
        organizationId: input.organizationId,
        product: { key: input.productKey },
      },
      select: { createdAt: true },
    }),
    db.saasNpsResponse.findMany({
      where: {
        organizationId: input.organizationId,
        userId: input.subjectKey,
      },
      select: { quarter: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    input.productKey === "erp_juridico"
      ? loadLegisproOnboarding(db, input.organizationId, input.now)
      : Promise.resolve(null),
    // Pedido de suporte DESTA pessoa, da organização, cujo chamado foi fechado.
    // O pedido de suporte é de um usuário da LeadForge (`lf:<id>`).
    input.subjectKey.startsWith("lf:")
      ? db.saasSupportRequest.findFirst({
          where: {
            organizationId: input.organizationId,
            requesterUserId: input.subjectKey.slice(3),
            ticket: { status: "CLOSED", closedAt: { not: null } },
          },
          orderBy: { createdAt: "desc" },
          select: { id: true, ticket: { select: { closedAt: true } } },
        })
      : Promise.resolve(null),
  ]);
  return {
    accountAgeDays: binding
      ? (input.now.getTime() - binding.createdAt.getTime()) / DAY
      : 0,
    lastAnsweredAt: responses[0]?.createdAt ?? null,
    answeredPeriods: new Set(responses.map((r) => r.quarter)),
    onboardingComplete:
      !!onboarding && onboarding.total > 0 && onboarding.complete,
    closedSupport: support?.ticket?.closedAt
      ? { requestId: support.id, closedAt: support.ticket.closedAt }
      : null,
  };
}

async function activeSurveys(db: Db, productKey: string) {
  return db.saasSurvey.findMany({
    where: { productKey, active: true, deletedAt: null },
    select: {
      id: true,
      kind: true,
      trigger: true,
      question: true,
      minDaysBetween: true,
    },
  });
}

/** A pesquisa devida agora para a pessoa, ou `null`. */
export async function dueSurvey(
  db: Db,
  input: {
    organizationId: string;
    productKey: string;
    subjectKey: string;
    now?: Date;
  },
): Promise<DueSurveyDTO | null> {
  const now = input.now ?? new Date();
  const surveys = await activeSurveys(db, input.productKey);
  if (surveys.length === 0) return null;
  const facts = await personFacts(db, { ...input, now });
  const due = pickDueSurvey(
    surveys.map((s) => ({
      id: s.id,
      trigger: s.trigger as SurveyTrigger,
      minDaysBetween: s.minDaysBetween,
    })),
    facts,
    now,
  );
  if (!due) return null;
  const survey = surveys.find((s) => s.id === due.surveyId)!;
  return {
    surveyId: survey.id,
    kind: survey.kind as SurveyKind,
    question: survey.question,
    periodKey: due.periodKey,
  };
}

export async function answerSurvey(
  db: Db,
  input: {
    organizationId: string;
    productKey: string;
    subjectKey: string;
    answer: z.infer<typeof answerSchema>;
    now?: Date;
  },
): Promise<{ created: boolean }> {
  const now = input.now ?? new Date();
  const survey = await db.saasSurvey.findFirst({
    where: {
      id: input.answer.surveyId,
      productKey: input.productKey,
      active: true,
      deletedAt: null,
    },
  });
  if (!survey) throw new NotFoundError("pesquisa inexistente");
  const kind = survey.kind as SurveyKind;
  if (!isValidScore(kind, input.answer.score)) {
    throw new BadRequestError("nota fora da escala");
  }
  // O servidor decide de novo: só responde quem a pesquisa está devida.
  const due = await dueSurvey(db, { ...input, now });
  if (
    !due ||
    due.surveyId !== survey.id ||
    due.periodKey !== input.answer.periodKey
  ) {
    return { created: false };
  }
  const rights = await loadEffectiveRights(
    db,
    AuthorizedOrganizationScope.fromLoadedRow({ id: input.organizationId }),
    input.productKey as SaasProductKey,
    { now },
  ).catch(() => null);
  try {
    await db.saasNpsResponse.create({
      data: {
        organizationId: input.organizationId,
        userId: input.subjectKey,
        quarter: due.periodKey,
        score: input.answer.score,
        comment: input.answer.comment ? input.answer.comment : null,
        surveyId: survey.id,
        kind,
        trigger: survey.trigger,
        productKey: input.productKey,
        packageCode: rights?.packageCode ?? null,
      },
    });
    return { created: true };
  } catch (e) {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2002"
    ) {
      return { created: false };
    }
    throw e;
  }
}
