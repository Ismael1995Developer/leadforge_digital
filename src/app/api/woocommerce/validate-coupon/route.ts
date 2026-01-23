import { NextRequest, NextResponse } from "next/server";
import { getWooCommerceConfig } from "@/lib/woocommerce";

// Forçar execução apenas em runtime, não durante build
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const { code, discount } = await request.json();

    if (!code || !discount) {
      return NextResponse.json(
        { valid: false, error: "Código e desconto são obrigatórios" },
        { status: 400 },
      );
    }

    const config = getWooCommerceConfig();

    // Criar cupom no WooCommerce via API
    const couponData = {
      code: code.toUpperCase(),
      discount_type: "percent",
      amount: discount.toString(),
      individual_use: true,
      usage_limit: 1,
      expiry_date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
        .toISOString()
        .split("T")[0],
    };

    const url = `${config.url}/wp-json/wc/v3/coupons`;
    const auth = Buffer.from(
      `${config.consumerKey}:${config.consumerSecret}`,
    ).toString("base64");

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${auth}`,
      },
      body: JSON.stringify(couponData),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("Erro ao criar cupom WooCommerce:", errorText);

      // Se o cupom já existe, considerar válido
      if (response.status === 400 && errorText.includes("already exists")) {
        return NextResponse.json({ valid: true });
      }

      return NextResponse.json(
        { valid: false, error: "Erro ao criar cupom no WooCommerce" },
        { status: 400 },
      );
    }

    const coupon = await response.json();
    return NextResponse.json({ valid: true, couponId: coupon.id });
  } catch (error: unknown) {
    console.error("Erro ao validar cupom WooCommerce:", error);
    const errorMessage =
      error instanceof Error ? error.message : "Erro interno";
    return NextResponse.json(
      { valid: false, error: errorMessage },
      { status: 500 },
    );
  }
}
