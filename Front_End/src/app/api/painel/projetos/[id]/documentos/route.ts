import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listProjectDocuments,
  addProjectDocument,
} from "@backend/lib/projetos/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const MAX_BYTES = 15 * 1024 * 1024; // 15 MB por arquivo

/** GET /api/painel/projetos/[id]/documentos — lista os anexos do projeto. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const documents = await listProjectDocuments(id);
    return NextResponse.json({ documents });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/projetos/[id]/documentos — upload (multipart) de um anexo. */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;

    const form = await req.formData();
    const file = form.get("file");
    const kind = String(form.get("kind") || "anexo").slice(0, 60);
    const label = form.get("label") ? String(form.get("label")) : undefined;

    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { error: "Arquivo ausente ou vazio." },
        { status: 400 },
      );
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        { error: "Arquivo acima do limite de 15 MB." },
        { status: 413 },
      );
    }

    const document = await addProjectDocument(id, file, kind, label);
    return NextResponse.json({ document }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
