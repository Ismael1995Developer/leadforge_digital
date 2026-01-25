import { NextRequest, NextResponse } from "next/server";
import { getWooCommerceProductReviews } from "@/lib/woocommerce";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const productId = parseInt(id);

    if (isNaN(productId)) {
      return NextResponse.json(
        { error: "ID do produto inválido" },
        { status: 400 },
      );
    }

    const searchParams = request.nextUrl.searchParams;
    const perPage = parseInt(searchParams.get("per_page") || "10");
    const page = parseInt(searchParams.get("page") || "1");
    const status =
      (searchParams.get("status") as "approved" | "hold" | "spam" | "all") ||
      "approved";

    console.log(`Buscando reviews para produto ${productId}...`);

    const reviews = await getWooCommerceProductReviews(productId, {
      perPage,
      page,
      status,
    });

    console.log(`Reviews encontradas: ${reviews.length}`);

    return NextResponse.json({
      success: true,
      reviews,
      count: reviews.length,
    });
  } catch (error: unknown) {
    console.error("Erro ao buscar reviews:", error);
    return NextResponse.json(
      {
        error: "Erro ao buscar avaliações",
        message: error instanceof Error ? error.message : "Erro desconhecido",
        details: error instanceof Error ? error.stack : undefined,
      },
      { status: 500 },
    );
  }
}
