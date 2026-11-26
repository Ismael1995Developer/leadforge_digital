import { NextResponse } from "next/server";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  fetchLegisproCapacity,
  readBridgeConfig,
} from "@backend/lib/saas-legispro-bridge/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Folga do servidor do LegisPro para o Master. Só leitura, sem dado pessoal. */
export async function GET() {
  try {
    await requireMasterAdmin();
    return NextResponse.json(await fetchLegisproCapacity(readBridgeConfig()), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
