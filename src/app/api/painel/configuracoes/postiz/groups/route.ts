import { NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  PostizProvider,
  PostizProviderError,
} from "@backend/lib/social-publications/postiz-provider";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Lista mínima para um seletor administrativo; não devolve credenciais. */
export async function GET() {
  try {
    await requireTenantAdmin();
    return NextResponse.json({
      groups: await new PostizProvider().listGroups(),
    });
  } catch (error) {
    if (error instanceof PostizProviderError) {
      return NextResponse.json(
        { error: error.message, status: error.code },
        { status: error.code === "BAD_REQUEST" ? 400 : 503 },
      );
    }
    return handleApiError(error);
  }
}
