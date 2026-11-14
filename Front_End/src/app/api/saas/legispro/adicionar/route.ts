import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { addLegisproToOrganization } from "@backend/lib/saas-signup/add-product";
import { SignupFlowError } from "@backend/lib/saas-signup/errors";
import { billingResponse, guardMutation, ok } from "../../assinaturas/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "Adicionar Legispro" (Feature-032.3): vincula o produto à organização do
 * titular logado e concede o trial da versão liberada. A organização sai da
 * sessão, nunca do corpo. Sem versão liberada: 409 e nada é gravado.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const result = await addLegisproToOrganization(me.id);
    return ok({ created: result.created }, result.created ? 201 : 200);
  } catch (error) {
    if (error instanceof SignupFlowError) {
      return ok({ error: error.message }, error.status);
    }
    return billingResponse(error);
  }
}
