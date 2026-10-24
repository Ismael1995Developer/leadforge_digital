import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listDocTemplates,
  createDocTemplate,
} from "@backend/lib/projetos/templates-repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 15 * 1024 * 1024; // 15 MB
const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** GET /api/painel/projetos/modelos — modelos .docx enviados (filtra por docId). */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const docId = req.nextUrl.searchParams.get("docId") || undefined;
    const templates = await listDocTemplates({ docId });
    return NextResponse.json({ templates });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/projetos/modelos — envia um modelo .docx (multipart). */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const form = await req.formData();
    const file = form.get("file");
    const docId = String(form.get("docId") || "").slice(0, 60);
    const concessionaria = form.get("concessionaria")
      ? String(form.get("concessionaria")).slice(0, 60)
      : null;
    const label = form.get("label") ? String(form.get("label")) : null;

    if (!docId) {
      return NextResponse.json(
        { error: "Documento (docId) é obrigatório." },
        { status: 400 },
      );
    }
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
    const isDocx =
      file.type === DOCX_MIME || file.name.toLowerCase().endsWith(".docx");
    if (!isDocx) {
      return NextResponse.json(
        { error: "Envie um arquivo .docx (modelo do Word com as tags)." },
        { status: 415 },
      );
    }

    const template = await createDocTemplate(
      file,
      docId,
      concessionaria,
      label,
      user.id,
    );
    return NextResponse.json({ template }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
