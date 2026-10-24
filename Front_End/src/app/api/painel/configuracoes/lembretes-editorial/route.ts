import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  getEditorialReminderSettings,
  updateEditorialReminderSettings,
  updateEditorialReminderSettingsSchema,
} from "@backend/lib/calendario-editorial/reminder-settings";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/configuracoes/lembretes-editorial — config do lembrete (admin). */
export async function GET() {
  try {
    await requireTenantAdmin();
    const settings = await getEditorialReminderSettings();
    return NextResponse.json({ settings });
  } catch (error) {
    return handleApiError(error);
  }
}

/** PATCH /api/painel/configuracoes/lembretes-editorial — atualiza a config (admin). */
export async function PATCH(req: NextRequest) {
  try {
    await requireTenantAdmin();
    const body = await req.json();
    const parsed = updateEditorialReminderSettingsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const settings = await updateEditorialReminderSettings(parsed.data);
    return NextResponse.json({ settings });
  } catch (error) {
    return handleApiError(error);
  }
}
