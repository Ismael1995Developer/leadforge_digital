import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listCreditCards,
  createCreditCard,
} from "@backend/lib/cartoes/repository";
import { createCreditCardSchema } from "@backend/lib/cartoes/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const activeOnly = searchParams.get("active") === "1";
    const cards = await listCreditCards({ activeOnly });
    return NextResponse.json({ cards });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();
    const parsed = createCreditCardSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const card = await createCreditCard(parsed.data, user.id);
    return NextResponse.json({ card }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
