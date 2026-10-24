/**
 * GET /api/painel/precifica/opcoes — listas leves (id+nome) de áreas técnicas,
 * complexidade e categorias de serviço (todas constantes fixas) e perfis de
 * SLA (DB), para popular selects no formulário de serviço.
 * Somente requireAuth (comercial também usa).
 */

import { NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { TECHNICAL_AREAS } from "@backend/lib/precifica/areas-tecnicas";
import { COMPLEXITY_PROFILES } from "@backend/lib/precifica/complexidade";
import { SERVICE_CATEGORIES } from "@backend/lib/precifica/categorias-servico";
import {
  listSlaProfiles,
  listComponentTemplates,
} from "@backend/lib/precifica/catalogo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAuth();
    const [sla, componentTemplates] = await Promise.all([
      listSlaProfiles(),
      listComponentTemplates(),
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
      serviceCategories: SERVICE_CATEGORIES.map((c) => ({
        id: c.id,
        name: c.name,
        example: c.example,
      })),
      componentTemplates: componentTemplates
        .filter((c) => c.active)
        .map((c) => ({
          id: c.id,
          name: c.name,
          kind: c.kind,
          hours: c.hours,
          unitPrice: c.unitPrice,
          defaultQuantity: c.defaultQuantity,
          technicalAreaId: c.technicalAreaId,
          consolidatable: c.consolidatable,
        })),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
