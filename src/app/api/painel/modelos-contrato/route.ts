import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import {
  listTemplates,
  createTemplate,
  ensureDefaultTemplate,
} from "@/lib/contratos/template-repository";
import { createTemplateSchema } from "@/lib/contratos/template-validation";
import { requireTenantAdmin } from "@/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAuth();
    await ensureDefaultTemplate();
    const templates = await listTemplates();
    return NextResponse.json({ templates });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireTenantAdmin();
    const body = await req.json();
    const parsed = createTemplateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const template = await createTemplate(parsed.data);
    return NextResponse.json({ template }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
