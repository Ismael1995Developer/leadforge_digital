import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  getActiveLogo,
  upsertLogo,
  deleteLogo,
} from "@backend/lib/marca/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    const logoData = await getActiveLogo();
    return NextResponse.json({ hasLogo: !!logoData, logoData });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest) {
  try {
    await requireAdmin();
    const body = await req.json().catch(() => ({}));
    const { logoData } = body as { logoData?: string };
    if (!logoData || typeof logoData !== "string") {
      return NextResponse.json(
        { error: "Envie logoData (data URI base64)." },
        { status: 400 },
      );
    }

    await upsertLogo(logoData);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Error && error.message.includes("Logo excede")) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof Error && error.message.includes("Formato inválido")) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return handleApiError(error);
  }
}

export async function DELETE() {
  try {
    await requireAdmin();
    await deleteLogo();
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
