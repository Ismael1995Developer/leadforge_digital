import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listProposals,
  createProposal,
} from "@backend/lib/propostas/repository";
import { createProposalSchema } from "@backend/lib/propostas/validation";
import type { ProposalStatus } from "@backend/lib/propostas/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID: ProposalStatus[] = ["DRAFT", "SENT", "ACCEPTED", "REJECTED"];

export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim() || undefined;
    const dealId = searchParams.get("dealId")?.trim() || undefined;
    const statusParam = searchParams.get("status");
    const status = VALID.includes(statusParam as ProposalStatus)
      ? (statusParam as ProposalStatus)
      : undefined;
    const proposals = await listProposals({ q, status, dealId });
    return NextResponse.json({ proposals });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();
    const parsed = createProposalSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const proposal = await createProposal(parsed.data, user.id);
    return NextResponse.json({ proposal }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
