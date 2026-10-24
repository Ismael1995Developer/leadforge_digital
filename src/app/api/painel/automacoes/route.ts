import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listAutomations,
  createAutomation,
} from "@backend/lib/automacoes/repository";
import { createAutomationSchema } from "@backend/lib/automacoes/validation";
import { maskAutomationForRole } from "@backend/lib/automacoes/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuth();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim() || undefined;
    const result = await listAutomations({ q });
    const isAdmin = user.role === "admin";
    return NextResponse.json({
      ...result,
      automations: result.automations.map((a) =>
        maskAutomationForRole(a, isAdmin),
      ),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();
    const parsed = createAutomationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const automation = await createAutomation(parsed.data, user.id, user.role);
    return NextResponse.json(
      { automation: maskAutomationForRole(automation, user.role === "admin") },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error);
  }
}
