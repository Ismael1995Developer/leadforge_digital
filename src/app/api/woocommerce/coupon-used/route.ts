import { NextRequest, NextResponse } from "next/server";
import { getWooCommerceConfig } from "@/lib/woocommerce";

export async function POST(request: NextRequest) {
  try {
    const { couponCode, pageType } = await request.json();

    if (!couponCode) {
      return NextResponse.json(
        { error: "Código do cupom é obrigatório" },
        { status: 400 },
      );
    }

    const config = getWooCommerceConfig();

    // Registrar uso do cupom no WordPress via meta_data ou log
    // Podemos criar um log customizado ou adicionar meta_data ao cupom
    const url = `${config.url}/wp-json/wc/v3/coupons`;
    const auth = Buffer.from(
      `${config.consumerKey}:${config.consumerSecret}`,
    ).toString("base64");

    // Buscar cupom existente
    const searchResponse = await fetch(
      `${url}?code=${encodeURIComponent(couponCode)}`,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Basic ${auth}`,
        },
      },
    );

    if (searchResponse.ok) {
      const coupons = await searchResponse.json();
      if (coupons.length > 0) {
        const coupon = coupons[0];

        // Adicionar meta_data indicando que foi usado
        const metaData = coupon.meta_data || [];
        metaData.push({
          key: "_used_at",
          value: new Date().toISOString(),
        });
        metaData.push({
          key: "_used_page_type",
          value: pageType || "ecommerce",
        });

        // Atualizar cupom com meta_data
        await fetch(`${url}/${coupon.id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Basic ${auth}`,
          },
          body: JSON.stringify({
            meta_data: metaData,
          }),
        });
      }
    }

    return NextResponse.json({
      success: true,
      message: "Uso do cupom registrado com sucesso",
    });
  } catch (error: unknown) {
    console.error("Erro ao registrar uso do cupom:", error);
    const errorMessage =
      error instanceof Error ? error.message : "Erro interno";
    return NextResponse.json({ error: errorMessage }, { status: 500 });
  }
}
