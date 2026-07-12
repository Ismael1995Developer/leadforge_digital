import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { getN8nConnectionInfo, saveN8nConnection } from "@/lib/n8n/client";
import { n8nConnectionSchema } from "@/lib/n8n/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/configuracoes/n8n — estado seguro, sem expor a API key. */
export async function GET() {
  try {
    await requireAdmin();
    return NextResponse.json({ connection: await getN8nConnectionInfo() });
  } catch (error) {
    return handleApiError(error);
  }
}

/** PUT /api/painel/configuracoes/n8n — persiste URL + key criptografada. */
export async function PUT(req: NextRequest) {
  try {
    await requireAdmin();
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
