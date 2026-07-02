/**
 * GET /api/painel/arquivos — lista arquivos enviados e relatórios arquivados
 * do espaço ativo. POST — upload manual para o espaço ativo.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { BadRequestError, handleApiError } from "@/lib/api";
import { createSpaceFile, listSpaceFiles } from "@/lib/arquivos/repository";
import { listArchivedReports } from "@/lib/retencao/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAuth();
    const [files, reports] = await Promise.all([
      listSpaceFiles(),
      listArchivedReports(),
    ]);
    return NextResponse.json({ files, reports });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new BadRequestError("Envie um arquivo.");
    }
    const created = await createSpaceFile(file, user.id);
    return NextResponse.json({ file: created }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
