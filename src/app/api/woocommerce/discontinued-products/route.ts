import { NextRequest, NextResponse } from "next/server";
import { getWooCommerceDiscontinuedProducts } from "@/lib/woocommerce";

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const perPage = parseInt(searchParams.get("per_page") || "20");
    const page = parseInt(searchParams.get("page") || "1");

    const products = await getWooCommerceDiscontinuedProducts({
      perPage,
      page,
    });

    return NextResponse.json({
      success: true,
      products,
      count: products.length,
    });
  } catch (error: unknown) {
    console.error("Erro ao buscar produtos descontinuados:", error);
    const errorMessage =
      error instanceof Error ? error.message : "Erro interno";
    return NextResponse.json(
      { error: errorMessage, products: [] },
      { status: 500 },
    );
  }
}
