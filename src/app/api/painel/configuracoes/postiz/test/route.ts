import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { PostizProvider } from "@/lib/social-publications/postiz-provider";
import { requireTenantAdmin } from "@/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Teste somente-leitura; credencial e URL são resolvidas apenas no servidor. */
export async function POST() {
  try {
    await requireTenantAdmin();
    const provider = new PostizProvider();
    return NextResponse.json({ health: await provider.testConnection() });
  } catch (error) {
    return handleApiError(error);
  }
}
