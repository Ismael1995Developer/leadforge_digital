import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listContracts,
  createContract,
} from "@backend/lib/contratos/repository";
import { createContractSchema } from "@backend/lib/contratos/validation";
import type { ContractStatus } from "@backend/lib/contratos/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID: ContractStatus[] = ["DRAFT", "SENT", "SIGNED", "CANCELLED"];

export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim() || undefined;
    const statusParam = searchParams.get("status");
    const status = VALID.includes(statusParam as ContractStatus)
      ? (statusParam as ContractStatus)
      : undefined;
    const contracts = await listContracts({ q, status });
    return NextResponse.json({ contracts });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();
    const parsed = createContractSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const contract = await createContract(parsed.data, user.id);
    return NextResponse.json({ contract }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
