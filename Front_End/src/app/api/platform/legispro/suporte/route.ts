import { NextRequest, after } from "next/server";
import {
  bridgeSupportSchema,
  createLegisproSupportRequest,
} from "@backend/lib/saas-legispro-bridge/support-bridge";
import { queueSupportTicketsNow } from "@backend/lib/agendador/trigger";
import { legisproWriteRoute } from "../read-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Rota de MÁQUINA (Feature-044): chamado aberto no LegisPro. Vira ticket na
 * fila da LeadForge pela rotina do agendador, pedida na hora depois da
 * resposta. Idempotente pela chave do formulário.
 *
 * POST ?tenantSlug=… { category, subject, description, idempotencyKey, requester }
 */
export function POST(req: NextRequest) {
  return legisproWriteRoute(
    req,
    "suporte",
    bridgeSupportSchema,
    async (db, organizationId, data) => {
      const result = await createLegisproSupportRequest(
        db,
        organizationId,
        data,
      );
      if (result.created) queueSupportTicketsNow(after);
      return result;
    },
  );
}
