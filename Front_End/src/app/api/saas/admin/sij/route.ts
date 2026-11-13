import { NextResponse } from "next/server";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  fetchLegisproSijStatus,
  readBridgeConfig,
} from "@backend/lib/saas-legispro-bridge/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Status do SIJ do Legispro para o Master (Feature-025): token configurado e
 * aceito pelo SIJ. Só leitura; o token mora no ambiente do Legispro.
 */
export async function GET() {
  try {
    await requireMasterAdmin();
    return NextResponse.json(await fetchLegisproSijStatus(readBridgeConfig()), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
