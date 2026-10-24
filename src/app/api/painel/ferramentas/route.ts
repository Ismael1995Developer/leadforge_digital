import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listTools,
  createTool,
  getToolStats,
} from "@backend/lib/ferramentas/repository";
import { createToolSchema } from "@backend/lib/ferramentas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim() || undefined;
    const category = searchParams.get("category")?.trim() || undefined;
    const activeOnly = searchParams.get("active") === "1";

    const [tools, stats] = await Promise.all([
      listTools({ q, category, activeOnly }),
      getToolStats(),
    ]);
    return NextResponse.json({ tools, stats });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();
    const parsed = createToolSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const tool = await createTool(parsed.data, user.id);
    return NextResponse.json({ tool }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
