import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  getN8nConnectionInfo,
  saveN8nConnection,
} from "@backend/lib/n8n/client";
import { n8nConnectionSchema } from "@backend/lib/n8n/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/configuracoes/n8n — estado seguro, sem expor a API key. */
export async function GET() {
  try {
    await requireTenantAdmin();
    return NextResponse.json({ connection: await getN8nConnectionInfo() });
  } catch (error) {
    return handleApiError(error);
  }
}

/** PUT /api/painel/configuracoes/n8n — persiste URL + key criptografada. */
export async function PUT(req: NextRequest) {
  try {
    await requireTenantAdmin();
    const parsed = n8nConnectionSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    return NextResponse.json({
      connection: await saveN8nConnection(parsed.data),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
