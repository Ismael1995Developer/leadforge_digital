/**
 * GET/POST /api/painel/clientes/[id]/calendario — Calendário Editorial do
 * cliente (posts de social mídia + reuniões). GET lista por mês (?year=&month=,
 * default mês atual); POST cria um item novo.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listContentPosts,
  createContentPost,
} from "@backend/lib/calendario-editorial/repository";
import { contentPostCreateSchema } from "@backend/lib/calendario-editorial/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;

    const now = new Date();
    const year =
      Number(req.nextUrl.searchParams.get("year")) || now.getFullYear();
    const month =
      Number(req.nextUrl.searchParams.get("month")) || now.getMonth() + 1;

    const posts = await listContentPosts(id, year, month);
    return NextResponse.json({ posts });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json();

    const parsed = contentPostCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const post = await createContentPost(id, parsed.data);
    return NextResponse.json({ post }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
