import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { testN8nConnection } from "@backend/lib/n8n/client";
import { n8nConnectionTestSchema } from "@backend/lib/n8n/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/painel/configuracoes/n8n/test — teste de leitura, sem mutação no n8n. */
export async function POST(req: NextRequest) {
  try {
    await requireTenantAdmin();
    const parsed = n8nConnectionTestSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    return NextResponse.json({ health: await testN8nConnection(parsed.data) });
  } catch (error) {
    return handleApiError(error);
  }
}
