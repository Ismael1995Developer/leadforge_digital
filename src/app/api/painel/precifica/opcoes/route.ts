/**
 * GET /api/painel/precifica/opcoes — listas leves (id+nome) de áreas técnicas
 * (constantes), perfis de complexidade (constantes), perfis de SLA e categorias
 * de serviço, para popular selects no formulário de serviço.
 * Somente requireAuth (comercial também usa).
 */

import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { TECHNICAL_AREAS } from "@/lib/precifica/areas-tecnicas";
import { COMPLEXITY_PROFILES } from "@/lib/precifica/complexidade";
import {
  listSlaProfiles,
  listServiceCategories,
} from "@/lib/precifica/catalogo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAuth();
    const [sla, categories] = await Promise.all([
      listSlaProfiles(),
      listServiceCategories(),
    ]);
    return NextResponse.json({
      technicalAreas: TECHNICAL_AREAS.map((a) => ({
        id: a.id,
        name: a.name,
      })),
      complexityProfiles: COMPLEXITY_PROFILES.map((c) => ({
        id: c.id,
        name: c.name,
        multiplier: c.multiplier,
        scoreMax: c.scoreMax,
      })),
      slaProfiles: sla
        .filter((s) => s.active)
        .map((s) => ({
          id: s.id,
          name: s.name,
          kind: s.kind,
          additionalPct: s.additionalPct,
          requiresApproval: s.requiresApproval,
        })),
      serviceCategories: categories
        .filter((c) => c.active)
        .map((c) => ({ id: c.id, name: c.name })),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
