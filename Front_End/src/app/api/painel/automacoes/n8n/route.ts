import { NextResponse } from "next/server";
import { requireAgencyAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listWorkflows, n8nHealth } from "@backend/lib/n8n/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/automacoes/n8n — saúde da conexão + workflows (p/ vincular). */
export async function GET() {
  try {
    await requireAgencyAuth();
    const [health, workflows] = await Promise.all([
      n8nHealth(),
      listWorkflows(),
    ]);
    return NextResponse.json({ ...health, workflows });
  } catch (error) {
    return handleApiError(error);
  }
}
