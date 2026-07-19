/**
 * GET/POST /api/painel/precifica/formas-pagamento — formas de pagamento com
 * taxas próprias (§18). Admin-only. Ver lib/precifica.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import {
  listPaymentMethods,
  createPaymentMethod,
} from "@/lib/precifica/repository";
import { createPaymentMethodSchema } from "@/lib/precifica/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    const methods = await listPaymentMethods();
    return NextResponse.json({ methods });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
    const body = await req.json();
    const parsed = createPaymentMethodSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const method = await createPaymentMethod(parsed.data);
    return NextResponse.json({ method }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
