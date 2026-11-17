import { NextRequest } from "next/server";
import { loadLegisproPlanView } from "@backend/lib/saas-legispro-bridge/plan-view";
import { legisproReadRoute } from "../read-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Rota de MÁQUINA (Feature-041): plano, situação, próxima cobrança e as 3
 * últimas faturas do escritório, para a tela "Plano e cobrança" do Legispro.
 * Só leitura; sem dado de pagamento.
 *
 * GET ?tenantSlug=… → { subscription, addons, nextCharge, invoices }
 */
export function GET(req: NextRequest) {
  return legisproReadRoute(req, "plano", loadLegisproPlanView);
}
