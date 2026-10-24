/**
 * Apuração mensal do custo Bolten (PR 4D.2) — painel do admin.
 *
 * GET  ?competence=AAAA-MM  → relatório da competência (previsto × real).
 * POST { action: "close" | "reconcile", competence } → fecha ou concilia.
 *
 * Somente admin do tenant (expõe custo e margem). Tenant e espaço vêm da
 * sessão — o corpo só carrega a ação e a competência. Nada aqui chama a
 * Bolten; o "real" é a conta a pagar do Financeiro.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { recordActivity } from "@backend/lib/auditoria/repository";
import {
  closeBoltenCompetence,
  getCompetenceReport,
  reconcileBoltenCompetence,
} from "@backend/lib/external-addons/bolten-cost-accrual-repository";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const competenceSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const actionSchema = z
  .object({
    action: z.enum(["close", "reconcile"]),
    competence: competenceSchema,
  })
  .strict();

export async function GET(request: NextRequest) {
  try {
    const access = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const raw = request.nextUrl.searchParams.get("competence");
    const competence = raw ? competenceSchema.parse(raw) : null;
    return NextResponse.json({
      report: await getCompetenceReport(
        { tenantId: access.tenantId, space },
        competence,
      ),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const access = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const body = actionSchema.parse(await request.json().catch(() => ({})));
    const scope = { tenantId: access.tenantId, space };

    if (body.action === "close") {
      return NextResponse.json({
        result: await closeBoltenCompetence(scope, body.competence),
      });
    }
    const result = await reconcileBoltenCompetence(scope, body.competence);
    if (!result.alreadyReconciled) {
      await recordActivity({
        tenantId: scope.tenantId,
        userId: access.user.id,
        actorName: access.user.name ?? null,
        space,
        type: "BOLTEN_COST_RECONCILED",
        module: "financeiro",
        entity: "ExternalAddonCostAccrual",
        entityId: result.payableInvoiceId,
        changes: [
          { field: "competencia", from: null, to: result.competence },
          { field: "linhas", from: null, to: result.lines },
        ],
      });
    }
    return NextResponse.json({ result });
  } catch (error) {
    return handleApiError(error);
  }
}
