import { NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listExternalAddonOptions } from "@backend/lib/external-addons/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Opcoes comerciais sem custo, cambio ou margem interna. */
export async function GET() {
  try {
    await requireAuth();
    return NextResponse.json({ addons: await listExternalAddonOptions() });
  } catch (error) {
    return handleApiError(error);
  }
}
