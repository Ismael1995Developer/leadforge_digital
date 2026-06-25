import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError, NotFoundError } from "@/lib/api";
import { getProject } from "@/lib/projetos/repository";
import { getProjectDocuments } from "@/lib/projetos/config";
import { generateOfficialDocx } from "@/lib/projetos/docx";
import { resolveTemplateBytes } from "@/lib/projetos/templates-repo";
import { DOC_FIELD_FALLBACKS } from "@/lib/projetos/field-aliases";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

type Params = { params: Promise<{ id: string; docId: string }> };

/**
 * GET /api/painel/projetos/[id]/docx/[docId]
 * Gera o documento OFICIAL preenchido (.docx) do projeto para a concessionária.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id, docId } = await params;

    const project = await getProject(id);
    if (!project) throw new NotFoundError("Projeto não encontrado");

    const doc = getProjectDocuments(
      project.serviceType,
      project.concessionaria,
    ).find((d) => d.id === docId);
    if (!doc) throw new NotFoundError("Documento não aplicável a este projeto");

    const templateBytes = await resolveTemplateBytes(
      doc,
      project.concessionaria,
    );
    if (!templateBytes) {
      return NextResponse.json(
        { error: "Nenhum modelo .docx disponível para este documento." },
        { status: 404 },
      );
    }

    // Mescla com fallback: campos vazios no doc herdam o valor do campo
    // equivalente do projeto (ex.: anexo_e.codigoUC ← project.data.uc).
    const own = (project.data?.[docId] as Record<string, unknown>) ?? {};
    const fallback = DOC_FIELD_FALLBACKS[docId] ?? {};
    const bag: Record<string, unknown> = { ...own };
    for (const [docKey, projKey] of Object.entries(fallback)) {
      if (bag[docKey] === undefined || bag[docKey] === "") {
        const v = project.data?.[projKey];
        if (v !== undefined && v !== "") bag[docKey] = v;
      }
    }
    const bytes = generateOfficialDocx(doc, bag, templateBytes);

    const safe = (project.code || project.title || "projeto")
      .normalize("NFKD")
      .replace(/[^\w.-]+/g, "_")
      .slice(0, 50);

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": DOCX_MIME,
        "Content-Disposition": `attachment; filename="${docId}-${safe}.docx"`,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
