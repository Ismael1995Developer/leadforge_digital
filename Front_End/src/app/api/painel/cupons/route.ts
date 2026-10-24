import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listCoupons, createCoupon } from "@backend/lib/cupons/repository";
import { createCouponSchema } from "@backend/lib/cupons/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/cupons — lista de cupons do espaço. */
export async function GET() {
  try {
    await requireAuth();
    const coupons = await listCoupons();
    return NextResponse.json({ coupons });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/cupons — cria um cupom. */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();
    const parsed = createCouponSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const coupon = await createCoupon(parsed.data, user.id);
    return NextResponse.json({ coupon }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
