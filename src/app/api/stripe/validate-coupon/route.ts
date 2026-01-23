import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";

// Forçar execução apenas em runtime, não durante build
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const { code, discount, pageType } = await request.json();

    if (!code || !discount) {
      return NextResponse.json(
        { valid: false, error: "Código e desconto são obrigatórios" },
        { status: 400 },
      );
    }

    // Validar variável de ambiente antes de inicializar Stripe
    if (!process.env.STRIPE_SECRET_KEY) {
      return NextResponse.json(
        { valid: false, error: "Stripe não configurado" },
        { status: 500 },
      );
    }

    // Inicializar Stripe apenas dentro do handler (runtime)
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, {
      apiVersion: "2025-02-24.acacia",
    });

    // Criar cupom no Stripe
    // Usar código em minúsculas e sem caracteres especiais para ID do Stripe
    const couponId = code.toLowerCase().replace(/[^a-z0-9]/g, "");

    try {
      const coupon = await stripe.coupons.create({
        id: couponId,
        percent_off: discount,
        duration: "once",
        max_redemptions: 1,
        redeem_by: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60, // 7 dias
        metadata: {
          pageType: pageType || "servicos",
          generatedAt: new Date().toISOString(),
          originalCode: code,
        },
      });

      return NextResponse.json({ valid: true, couponId: coupon.id });
    } catch (error: unknown) {
      // Se o cupom já existe, considerar válido
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "resource_already_exists"
      ) {
        return NextResponse.json({ valid: true, couponId: couponId });
      }

      throw error;
    }
  } catch (error: unknown) {
    console.error("Erro ao validar cupom Stripe:", error);
    const errorMessage =
      error instanceof Error ? error.message : "Erro interno";
    return NextResponse.json(
      { valid: false, error: errorMessage },
      { status: 400 },
    );
  }
}
