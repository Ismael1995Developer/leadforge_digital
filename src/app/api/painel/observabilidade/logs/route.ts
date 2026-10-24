/**
 * Listagem de `TechnicalLogEvent` (Fase 7.6) — exclusiva de Administrador
 * Master (`requireMasterAdmin()`). Só extrai os campos nomeados de
 * `searchParams` — nunca repassa a query crua pro repositório/Prisma.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listTechnicalLogs } from "@backend/lib/observability/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function numberParam(value: string | null): number | undefined {
  if (!value) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export async function GET(req: NextRequest) {
  try {
    await requireMasterAdmin();

    const params = req.nextUrl.searchParams;
    const result = await listTechnicalLogs({
      level: params.get("level") ?? undefined,
      scope: params.get("scope") ?? undefined,
      action: params.get("action") ?? undefined,
      requestId: params.get("requestId") ?? undefined,
      from: params.get("from") ?? undefined,
      to: params.get("to") ?? undefined,
      message: params.get("message") ?? undefined,
      page: numberParam(params.get("page")),
      pageSize: numberParam(params.get("pageSize")),
    });

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
