import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import {
  buildLegisproOwnerEntry,
  type OwnerEntryResult,
} from "@backend/lib/saas-legispro-bridge/owner-entry";
import { billingResponse, guardMutation, ok } from "../../assinaturas/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FAILURE: Record<
  Extract<OwnerEntryResult, { ok: false }>["reason"],
  { status: number; error: string }
> = {
  disabled: {
    status: 503,
    error: "O acesso ao LegisPro ainda não está disponível.",
  },
  no_product: {
    status: 409,
    error: "Sua organização ainda não usa o LegisPro.",
  },
  not_provisioned: {
    status: 409,
    error: "O escritório ainda está sendo preparado.",
  },
  legispro_unavailable: {
    status: 502,
    error: "O LegisPro não respondeu agora. Tente de novo em instantes.",
  },
  rate_limited: {
    status: 429,
    error: "Muitas tentativas. Tente de novo em instantes.",
  },
};

/**
 * "Abrir LegisPro" (Feature-033.D2): devolve o link de acesso de uso único
 * (5 min) ao escritório do titular logado. A organização vem da sessão.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const result = await buildLegisproOwnerEntry(me.id);
    if (!result.ok) {
      const failure = FAILURE[result.reason];
      return ok({ error: failure.error, code: result.reason }, failure.status);
    }
    return ok({ url: result.url });
  } catch (error) {
    return billingResponse(error);
  }
}
