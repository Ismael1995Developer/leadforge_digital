import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listTemplates,
  createTemplate,
} from "@backend/lib/templates/repository";
import { createTemplateSchema } from "@backend/lib/templates/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim() || undefined;
    const category = searchParams.get("category")?.trim() || undefined;
    const channel = searchParams.get("channel")?.trim() || undefined;
    const favoriteOnly = searchParams.get("favoriteOnly") === "1";
    const includeInactive = searchParams.get("includeInactive") === "1";
    const sortParam = searchParams.get("sort");
    const sort =
      sortParam === "recent" || sortParam === "usage" || sortParam === "az"
        ? sortParam
        : undefined;
    const templates = await listTemplates({
      q,
      category,
      channel,
      favoriteOnly,
      includeInactive,
      sort,
    });
    return NextResponse.json({ templates });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();
    const parsed = createTemplateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const template = await createTemplate(parsed.data, user.id);
    return NextResponse.json({ template }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
