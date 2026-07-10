import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { getCompanyInfo, updateCompanyInfo } from "@/lib/empresa/repository";
import { updateCompanyInfoSchema } from "@/lib/empresa/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/configuracoes/empresa — dados de contato da empresa (admin). */
export async function GET() {
  try {
    await requireAdmin();
    const company = await getCompanyInfo();
    return NextResponse.json({ company });
  } catch (error) {
    return handleApiError(error);
  }
}

/** PATCH /api/painel/configuracoes/empresa — atualiza os dados de contato (admin). */
export async function PATCH(req: NextRequest) {
  try {
    await requireAdmin();
    const body = await req.json();
    const parsed = updateCompanyInfoSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const company = await updateCompanyInfo(parsed.data);
    return NextResponse.json({ company });
  } catch (error) {
    return handleApiError(error);
  }
}
