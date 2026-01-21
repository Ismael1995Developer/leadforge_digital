import { NextRequest, NextResponse } from "next/server";
import { getWooCommerceConfig } from "@/lib/woocommerce";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { productId, variationId, quantity = 1 } = body;

    if (!productId) {
      return NextResponse.json(
        { error: "ID do produto é obrigatório" },
        { status: 400 },
      );
    }

    const config = getWooCommerceConfig();

    // Construir URLs - usar carrinho primeiro (mais confiável), depois checkout
    let cartUrl: string;
    let checkoutUrl: string;

    if (variationId) {
      // Para variações - formato simplificado que WooCommerce aceita melhor
      cartUrl = `${config.url}/carrinho/?add-to-cart=${productId}&variation_id=${variationId}&quantity=${quantity}`;
      checkoutUrl = `${config.url}/checkout/?add-to-cart=${productId}&variation_id=${variationId}&quantity=${quantity}`;
    } else {
      // Para produtos simples
      cartUrl = `${config.url}/carrinho/?add-to-cart=${productId}&quantity=${quantity}`;
      checkoutUrl = `${config.url}/checkout/?add-to-cart=${productId}&quantity=${quantity}`;
    }

    return NextResponse.json({
      success: true,
      checkout_url: checkoutUrl,
      cart_url: cartUrl, // URL do carrinho (mais confiável)
    });
  } catch (error) {
    console.error("Erro ao gerar URL de checkout:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Erro ao processar checkout",
      },
      { status: 500 },
    );
  }
}
