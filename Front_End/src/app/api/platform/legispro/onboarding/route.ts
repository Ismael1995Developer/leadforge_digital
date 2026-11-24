import { NextRequest } from "next/server";
import { z } from "zod";
import {
  loadLegisproOnboarding,
  snoozeOnboardingFor,
  LEGISPRO_PRODUCT,
} from "@backend/lib/saas-onboarding/configured";
import { legisproReadRoute, legisproWriteRoute } from "../read-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Rota de MÁQUINA (Feature-052.4): primeiros passos do escritório no LegisPro,
 * concluídos pelos fatos de uso que a própria ponte trouxe (052.1). A
 * organização vem do slug autenticado, nunca do corpo.
 *
 * GET  ?tenantSlug=…  → passos, progresso e "continuar depois"
 * POST ?tenantSlug=…  → "continuar depois" (esconde o cartão por 3 dias)
 */
export function GET(req: NextRequest) {
  return legisproReadRoute(req, "onboarding", (db, organizationId) =>
    loadLegisproOnboarding(db, organizationId),
  );
}

export function POST(req: NextRequest) {
  return legisproWriteRoute(
    req,
    "onboarding",
    z.object({}).strict(),
    (db, organizationId) =>
      snoozeOnboardingFor(db, organizationId, LEGISPRO_PRODUCT),
  );
}
