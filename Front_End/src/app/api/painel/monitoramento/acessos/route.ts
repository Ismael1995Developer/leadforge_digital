/**
 * GET /api/painel/monitoramento/acessos — histórico de login/logout/falhas.
 *
 * Só o administrador do tenant (ou o Master) chega aqui: a lista tem IP e
 * e-mail tentado, que são dado pessoal guardado pela finalidade de segurança.
 */

import { NextRequest, NextResponse } from "next/server";
import type { UserAccessKind } from "@prisma/client";
import { handleApiError } from "@backend/lib/api";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { listAccessEvents } from "@backend/lib/monitoramento/access";
import { parsePage, parseRange } from "@backend/lib/monitoramento/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KINDS = new Set([
  "LOGIN_SUCCESS",
  "LOGIN_FAILED",
  "LOGOUT",
  "SESSION_REVOKED",
]);

export async function GET(req: NextRequest) {
  try {
    const access = await requireTenantAdmin();
    const range = parseRange(req.nextUrl.searchParams);
    if ("error" in range) {
      return NextResponse.json({ error: range.error }, { status: 400 });
    }
    const { page, pageSize } = parsePage(req.nextUrl.searchParams);
    const kindRaw = req.nextUrl.searchParams.get("tipo");

    return NextResponse.json(
      await listAccessEvents({
        tenantId: access.tenantId,
        from: range.from,
        to: range.to,
        userId: req.nextUrl.searchParams.get("usuario") ?? undefined,
        kind:
          kindRaw && KINDS.has(kindRaw)
            ? (kindRaw as UserAccessKind)
            : undefined,
        canSeeIp: true, // provado pelo guard
        page,
        pageSize,
      }),
    );
  } catch (error) {
    return handleApiError(error);
  }
}
