import { NextRequest } from "next/server";
import {
  bridgeSupportSchema,
  createLegisproSupportRequest,
} from "@backend/lib/saas-legispro-bridge/support-bridge";
import { legisproWriteRoute } from "../read-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Rota de MÁQUINA (Feature-044): chamado aberto no LegisPro. Vira ticket na
 * fila da LeadForge pelo agendador. Idempotente pela chave do formulário.
 *
 * POST ?tenantSlug=… { category, subject, description, idempotencyKey, requester }
 */
export function POST(req: NextRequest) {
  return legisproWriteRoute(
    req,
    "suporte",
    bridgeSupportSchema,
    createLegisproSupportRequest,
  );
}
