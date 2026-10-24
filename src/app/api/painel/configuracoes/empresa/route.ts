import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  getCompanyInfo,
  updateCompanyInfo,
} from "@backend/lib/empresa/repository";
import { updateCompanyInfoSchema } from "@backend/lib/empresa/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/configuracoes/empresa — dados de contato da empresa (admin). */
export async function GET() {
  try {
    await requireTenantAdmin();
    const company = await getCompanyInfo();
    return NextResponse.json({ company });
  } catch (error) {
    return handleApiError(error);
  }
}

/** PATCH /api/painel/configuracoes/empresa — atualiza os dados de contato (admin). */
export async function PATCH(req: NextRequest) {
  try {
    await requireTenantAdmin();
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
