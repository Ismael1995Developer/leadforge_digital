import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { testN8nConnection } from "@/lib/n8n/client";
import { n8nConnectionTestSchema } from "@/lib/n8n/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/painel/configuracoes/n8n/test — teste de leitura, sem mutação no n8n. */
export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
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
