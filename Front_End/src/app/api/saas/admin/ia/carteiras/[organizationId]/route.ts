import { NextResponse } from "next/server";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getAiWallet } from "@backend/lib/saas-ai/wallet";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Saldo de IA e últimos lançamentos de uma organização (027.2). Só Master. */
export async function GET(
  _req: Request,
  context: { params: Promise<{ organizationId: string }> },
) {
  try {
    await requireMasterAdmin();
    const { organizationId } = await context.params;
    if (!/^[a-zA-Z0-9_-]{8,40}$/.test(organizationId)) {
      return NextResponse.json(
        { error: "Organização inválida." },
        { status: 400 },
      );
    }
    return NextResponse.json(await getAiWallet(organizationId), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
