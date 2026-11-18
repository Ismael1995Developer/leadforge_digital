import { NextRequest } from "next/server";
import {
  bridgeIdeaSchema,
  createLegisproIdea,
} from "@backend/lib/saas-legispro-bridge/support-bridge";
import { legisproWriteRoute } from "../read-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Rota de MÁQUINA (Feature-044): sugestão enviada pelo LegisPro. Aparece em
 * Gestão SaaS › Crescimento › Ideias.
 *
 * POST ?tenantSlug=… { title, description, requester }
 */
export function POST(req: NextRequest) {
  return legisproWriteRoute(
    req,
    "sugestoes",
    bridgeIdeaSchema,
    createLegisproIdea,
  );
}
