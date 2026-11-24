import { NextRequest } from "next/server";
import { z } from "zod";
import { BadRequestError } from "@backend/lib/api-errors";
import { SUBJECT_PATTERN } from "@backend/lib/saas-client-notifications/types";
import {
  answerSchema,
  answerSurvey,
  dueSurvey,
} from "@backend/lib/saas-nps/surveys";
import { legisproReadRoute, legisproWriteRoute } from "../read-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PRODUCT = "erp_juridico";

/** Só pessoas do LegisPro (`lp:<id>`); a organização vem do slug autenticado. */
const subjectSchema = z
  .string()
  .regex(SUBJECT_PATTERN)
  .refine((s) => s.startsWith("lp:"));

/**
 * Rota de MÁQUINA (Feature-054.1): pesquisa NPS/CSAT do escritório no
 * LegisPro. O servidor decide se a pesquisa está devida (frequência, período,
 * gatilho) e repete a decisão ao receber a resposta.
 *
 * GET  ?tenantSlug&sujeito=lp:<id> → { survey: {...} | null }
 * POST ?tenantSlug  { sujeito, surveyId, periodKey, score, comment? }
 */
export function GET(req: NextRequest) {
  return legisproReadRoute(req, "pesquisa", async (db, organizationId) => {
    const subject = subjectSchema.safeParse(
      req.nextUrl.searchParams.get("sujeito"),
    );
    if (!subject.success) throw new BadRequestError("sujeito inválido");
    return {
      survey: await dueSurvey(db, {
        organizationId,
        productKey: PRODUCT,
        subjectKey: subject.data,
      }),
    };
  });
}

const bodySchema = answerSchema.extend({ sujeito: subjectSchema }).strict();

export function POST(req: NextRequest) {
  return legisproWriteRoute(
    req,
    "pesquisa",
    bodySchema,
    (db, organizationId, { sujeito, ...answer }) =>
      answerSurvey(db, {
        organizationId,
        productKey: PRODUCT,
        subjectKey: sujeito,
        answer,
      }),
  );
}
