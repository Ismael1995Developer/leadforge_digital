/**
 * GET /api/painel/precifica/opcoes — listas leves (id+nome) de áreas técnicas,
 * perfis de complexidade, perfis de SLA e categorias de serviço, para popular
 * selects no formulário de serviço e na calculadora (Fase 3). Somente requireAuth
 * (comercial também usa); NÃO expõe custo por hora nem parâmetros internos —
 * esses continuam em endpoints admin. Ver lib/precifica/catalogo.
 */

import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import {
  listTechnicalAreas,
  listPaymentMethods,
} from "@/lib/precifica/repository";
import {
  listComplexityProfiles,
  listSlaProfiles,
  listServiceCategories,
} from "@/lib/precifica/catalogo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAuth();
    const [areas, complexity, sla, categories, payments] = await Promise.all([
      listTechnicalAreas(),
      listComplexityProfiles(),
      listSlaProfiles(),
      listServiceCategories(),
      listPaymentMethods(),
    ]);
    return NextResponse.json({
      technicalAreas: areas
        .filter((a) => a.active)
        .map((a) => ({ id: a.id, name: a.name })),
      complexityProfiles: complexity
        .filter((c) => c.active)
        .map((c) => ({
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
      paymentMethods: payments
        .filter((p) => p.active)
        .map((p) => ({
          id: p.id,
          name: p.name,
          maxInstallments: p.maxInstallments,
        })),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
