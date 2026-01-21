import { NextRequest, NextResponse } from "next/server";
import { getWooCommerceConfig } from "@/lib/woocommerce";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { items, coupon } = body;

    if (!items || items.length === 0) {
      return NextResponse.json(
        { error: "Nenhum item no carrinho" },
        { status: 400 },
      );
    }

    const config = getWooCommerceConfig();

    // Construir parâmetros para adicionar produtos ao carrinho do WooCommerce
    const cartParams: string[] = [];

    interface CartItem {
      id: string | number;
      quantity: number;
    }

    items.forEach((item: CartItem) => {
      // Extrair product_id e variation_id do ID do item (formato: wc-{productId} ou wc-{productId}-{variationId})
      const itemId = item.id.toString().replace("wc-", "");
      const parts = itemId.split("-");
      const productId = parts[0];
      const variationId = parts.length > 1 ? parts[1] : null;

      if (variationId) {
        cartParams.push(`add-to-cart=${productId}`);
        cartParams.push(`variation_id[${productId}]=${variationId}`);
        cartParams.push(`quantity[${productId}]=${item.quantity}`);
      } else {
        cartParams.push(`add-to-cart=${productId}`);
        cartParams.push(`quantity[${productId}]=${item.quantity}`);
      }
    });

    // Construir URL de checkout do WooCommerce
    const checkoutUrl = `${config.url}/checkout/?${cartParams.join("&")}`;

    // Se houver cupom, adicionar ao final
    if (coupon) {
      // O cupom será aplicado no checkout do WooCommerce
      // WooCommerce geralmente aceita cupons via URL ou no formulário de checkout
    }

    return NextResponse.json({
      success: true,
      checkout_url: checkoutUrl,
      message: "Redirecionando para checkout do WooCommerce",
    });
  } catch (error) {
    console.error("Erro ao processar checkout WooCommerce:", error);
    return NextResponse.json(
      { error: "Erro ao processar checkout" },
      { status: 500 },
    );
  }
}
