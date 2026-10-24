import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getProject } from "@backend/lib/projetos/repository";
import { generateProjectPdf } from "@backend/lib/projetos/pdf";
import { formatFromQueryString } from "@backend/lib/documentos/format-options";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/painel/projetos/[id]/pdf — resumo do projeto/formulário em PDF. */
export async function GET(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const project = await getProject(id);
    if (!project) throw new NotFoundError("Projeto não encontrado");

    const format = formatFromQueryString(req.nextUrl.searchParams);
    const bytes = await generateProjectPdf(project, format);
    const safe = (project.code || project.title || "projeto")
      .normalize("NFKD")
      .replace(/[^\w.-]+/g, "_")
      .slice(0, 60);

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="resumo-${safe}.pdf"`,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
