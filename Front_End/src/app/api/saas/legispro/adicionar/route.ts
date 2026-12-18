import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { addLegisproToOrganization } from "@backend/lib/saas-signup/add-product";
import { SignupFlowError } from "@backend/lib/saas-signup/errors";
import { TrialUnavailableError } from "@backend/lib/saas-signup/trial-claim-store";
import { billingResponse, guardMutation, ok } from "../../assinaturas/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "Adicionar Legispro" (Feature-032.3): vincula o produto à organização do
 * titular logado e concede o trial da versão liberada (076.3: sem trial se o
 * titular já tiver usado o teste do LegisPro). A organização sai da
 * sessão, nunca do corpo. Sem versão liberada: 409 e nada é gravado.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const result = await addLegisproToOrganization(me.id);
    // 076.3: `trialAlreadyUsed` só diz que veio sem teste; nunca qual chave.
    return ok(
      { created: result.created, trialAlreadyUsed: result.trialAlreadyUsed },
      result.created ? 201 : 200,
    );
  } catch (error) {
    // 076.3: teste temporariamente indisponível vai com `code`, para a tela
    // mostrar aviso neutro (não erro). Nada foi gravado.
    if (error instanceof TrialUnavailableError) {
      return ok({ error: error.message, code: error.code }, error.status);
    }
    if (error instanceof SignupFlowError) {
      return ok({ error: error.message }, error.status);
    }
    return billingResponse(error);
  }
}
