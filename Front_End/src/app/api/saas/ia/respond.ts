import { NextResponse } from "next/server";
import { AiGatewayError } from "@backend/lib/saas-ai/gateway";
import { AiRouterError } from "@backend/lib/saas-ai/router";
import { AiTaskInputError } from "@backend/lib/saas-ai/tasks";
import { AiWalletError } from "@backend/lib/saas-ai/wallet";
import { billingResponse } from "../assinaturas/respond";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Erros da IA viram `{ error, code }` com o status do domínio; o resto segue o
 * padrão da cobrança (Zod, titular, CSRF).
 */
export function aiResponse(error: unknown): NextResponse {
  if (
    error instanceof AiGatewayError ||
    error instanceof AiRouterError ||
    error instanceof AiWalletError
  ) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status, headers: NO_STORE },
    );
  }
  if (error instanceof AiTaskInputError) {
    return NextResponse.json(
      { error: error.message, code: "INVALID_INPUT" },
      { status: 400, headers: NO_STORE },
    );
  }
  return billingResponse(error);
}
