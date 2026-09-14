import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { PostizProvider } from "@/lib/social-publications/postiz-provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Teste somente-leitura; credencial e URL são resolvidas apenas no servidor. */
export async function POST() {
  try {
    await requireAdmin();
    const provider = new PostizProvider();
    return NextResponse.json({ health: await provider.testConnection() });
  } catch (error) {
    return handleApiError(error);
  }
}
