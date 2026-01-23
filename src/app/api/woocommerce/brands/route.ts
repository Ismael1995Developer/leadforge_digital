import { NextResponse } from "next/server";
import { getWooCommerceBrands } from "@/lib/woocommerce";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    console.log("[API Brands] Iniciando busca de marcas...");

    const brands = await getWooCommerceBrands();

    console.log("[API Brands] Marcas recebidas:", brands.length);

    if (brands.length === 0) {
      console.warn(
        "[API Brands] Nenhuma marca retornada - pode ser que não existam marcas no WordPress ou há um problema de conexão",
      );
    }

    return NextResponse.json({
      brands: brands || [],
      success: true,
      count: brands.length,
    });
  } catch (error) {
    console.error("[API Brands] Erro ao buscar marcas:", error);
    if (error instanceof Error) {
      console.error("[API Brands] Mensagem:", error.message);
      console.error("[API Brands] Stack:", error.stack);
    }
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Erro ao buscar marcas",
        brands: [],
        success: false,
      },
      { status: 500 },
    );
  }
}
