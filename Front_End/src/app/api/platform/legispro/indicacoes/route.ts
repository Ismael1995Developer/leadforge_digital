import { NextRequest } from "next/server";
import { loadLegisproReferral } from "@backend/lib/saas-legispro-bridge/support-bridge";
import { legisproReadRoute } from "../read-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Rota de MÁQUINA (Feature-044): programa de indicação do LegisPro para o
 * escritório — código, números, regras e o caminho do link.
 *
 * GET ?tenantSlug=…
 */
export function GET(req: NextRequest) {
  return legisproReadRoute(req, "indicacoes", loadLegisproReferral);
}
