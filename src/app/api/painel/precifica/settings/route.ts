/**
 * GET/PUT /api/painel/precifica/settings — parâmetros globais de precificação
 * (singleton por tenant). Admin-only (config financeira). Ver lib/precifica.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import {
  getPricingSettings,
  updatePricingSettings,
} from "@/lib/precifica/repository";
import { pricingSettingsSchema } from "@/lib/precifica/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    const settings = await getPricingSettings();
    return NextResponse.json({ settings });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await requireAdmin();
    const body = await req.json();
    const parsed = pricingSettingsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const settings = await updatePricingSettings(parsed.data, user.id);
    return NextResponse.json({ settings });
  } catch (error) {
    return handleApiError(error);
  }
}
