import { NextRequest } from "next/server";
import { loadLegisproExtrasView } from "@backend/lib/saas-legispro-bridge/plan-view";
import { legisproReadRoute } from "../read-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Rota de MÁQUINA (Feature-041): upgrade, recursos extras e serviços de
 * pagamento único que o escritório pode contratar, com os preços do Master.
 *
 * GET ?tenantSlug=… → { upgrade, addons, services }
 */
export function GET(req: NextRequest) {
  return legisproReadRoute(req, "extras", loadLegisproExtrasView);
}
