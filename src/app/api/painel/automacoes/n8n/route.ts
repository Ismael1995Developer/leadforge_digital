import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { listWorkflows, n8nHealth, n8nBaseUrl } from "@/lib/n8n/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/automacoes/n8n — saúde da conexão + workflows (p/ vincular). */
export async function GET() {
  try {
    await requireAuth();
    const [health, workflows] = await Promise.all([
      n8nHealth(),
      listWorkflows(),
    ]);
    return NextResponse.json({ ...health, baseUrl: n8nBaseUrl(), workflows });
  } catch (error) {
    return handleApiError(error);
  }
}
