import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { acceptAiTerms, getAiTermsStatus } from "@backend/lib/saas-ai/terms";
import { guardMutation, ok } from "../../assinaturas/respond";
import { aiResponse } from "../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Situação do aceite dos termos de IA da organização do titular. */
export async function GET() {
  try {
    const me = await requireSessionAuth();
    return ok(await getAiTermsStatus(me.id));
  } catch (error) {
    return aiResponse(error);
  }
}

/** O titular (com 2FA) aceita a versão vigente dos termos de IA. */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    return ok(await acceptAiTerms(me.id, { now: new Date() }));
  } catch (error) {
    return aiResponse(error);
  }
}
