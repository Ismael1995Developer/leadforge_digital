import { NextRequest, after } from "next/server";
import { monitoringRequestSchema } from "@backend/lib/saas-legispro-bridge/monitoring/validation";
import { receiveMonitoringRequest } from "@backend/lib/saas-legispro-bridge/monitoring/repository";
import { queueSupportTicketsNow } from "@backend/lib/agendador/trigger";
import { legisproWriteRoute } from "../../../read-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Rota de MÁQUINA (Feature-063): pedido estruturado do monitoramento SIJ do
 * LegisPro (ativação ou desativação no fornecedor). Idempotente pela chave do
 * LegisPro, que é a mesma do chamado de reserva: nunca dois chamados.
 *
 * POST ?tenantSlug=… { version: 1, requestId, idempotencyKey, operation, … }
 * Contrato: docs/monitoramento-juridico/LEADFORGE-CONTRACT.md (legispro).
 */
export function POST(req: NextRequest) {
  return legisproWriteRoute(
    req,
    "sij-ativacoes",
    monitoringRequestSchema,
    async (db, organizationId, data) => {
      const result = await receiveMonitoringRequest(db, organizationId, data);
      // O pedido abre um chamado: vira ticket na hora, não na próxima volta.
      queueSupportTicketsNow(after);
      return result;
    },
  );
}
