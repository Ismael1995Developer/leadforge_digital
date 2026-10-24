import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getMonitoringHealth } from "@backend/lib/campanhas/monitoramento";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const clientId = new URL(req.url).searchParams.get("clientId")?.trim();
    if (!clientId) {
      return NextResponse.json({ error: "Informe clientId." }, { status: 400 });
    }
    const health = await getMonitoringHealth(clientId);
    return NextResponse.json({ health });
  } catch (error) {
    return handleApiError(error);
  }
}
