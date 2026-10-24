import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getProject } from "@backend/lib/projetos/repository";
import { getProjectDocuments } from "@backend/lib/projetos/config";
import { generateOfficialDocx } from "@backend/lib/projetos/docx";
import { generateOfficialDocumentPdf } from "@backend/lib/projetos/pdf";
import { resolveTemplateBytes } from "@backend/lib/projetos/templates-repo";
import { DOC_FIELD_FALLBACKS } from "@backend/lib/projetos/field-aliases";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

type Params = { params: Promise<{ id: string; docId: string }> };

/**
 * GET /api/painel/projetos/[id]/docx/[docId]
 * Gera o documento OFICIAL preenchido (.docx ou .pdf) do projeto.
 * ?format=pdf → gera PDF dos campos; caso contrário → .docx (padrão).
 */
export async function GET(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id, docId } = await params;
    const wantPdf = req.nextUrl.searchParams.get("format") === "pdf";

    const project = await getProject(id);
    if (!project) throw new NotFoundError("Projeto não encontrado");

    const doc = getProjectDocuments(
      project.serviceType,
      project.concessionaria,
    ).find((d) => d.id === docId);
    if (!doc) throw new NotFoundError("Documento não aplicável a este projeto");

    const safe = (project.code || project.title || "projeto")
      .normalize("NFKD")
      .replace(/[^\w.-]+/g, "_")
      .slice(0, 50);

    // Mescla com fallback: campos vazios herdam do projeto principal.
    const own = (project.data?.[docId] as Record<string, unknown>) ?? {};
    const fallback = DOC_FIELD_FALLBACKS[docId] ?? {};
    const bag: Record<string, unknown> = { ...own };
    for (const [docKey, projKey] of Object.entries(fallback)) {
      if (bag[docKey] === undefined || bag[docKey] === "") {
        const v = project.data?.[projKey];
        if (v !== undefined && v !== "") bag[docKey] = v;
      }
    }

    if (wantPdf) {
      const bytes = await generateOfficialDocumentPdf(doc, bag, project.title);
      return new NextResponse(new Uint8Array(bytes), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${docId}-${safe}.pdf"`,
        },
      });
    }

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

    const bytes = generateOfficialDocx(doc, bag, templateBytes);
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
