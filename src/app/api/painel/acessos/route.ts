import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listAccesses,
  createAccess,
  getAccessStats,
} from "@backend/lib/acessos/repository";
import { createAccessSchema } from "@backend/lib/acessos/validation";
import type { AccessStatus } from "@backend/lib/acessos/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim() || undefined;
    const status = (searchParams.get("status")?.trim() || undefined) as
      | AccessStatus
      | undefined;
    const clientId = searchParams.get("clientId")?.trim() || undefined;

    const [accesses, stats] = await Promise.all([
      listAccesses({ q, status, clientId }),
      getAccessStats(),
    ]);
    return NextResponse.json({ accesses, stats });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();
    const parsed = createAccessSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const access = await createAccess(parsed.data, user.id);
    return NextResponse.json({ access }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
