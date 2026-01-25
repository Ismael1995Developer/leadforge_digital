import { NextResponse } from "next/server";
import { getWooCommerceBrands } from "@/lib/woocommerce";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  // #region agent log
  fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      location: "api/woocommerce/brands/route.ts:7",
      message: "API GET entry",
      data: {},
      timestamp: Date.now(),
      sessionId: "debug-session",
      runId: "run1",
      hypothesisId: "B",
    }),
  }).catch(() => {});
  // #endregion
  try {
    console.log("[API Brands] Iniciando busca de marcas...");

    const brands = await getWooCommerceBrands();

    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "api/woocommerce/brands/route.ts:11",
        message: "Brands received from function",
        data: {
          count: brands.length,
          isArray: Array.isArray(brands),
          brands: brands.slice(0, 5),
        },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "B",
      }),
    }).catch(() => {});
    // #endregion

    console.log("[API Brands] Marcas recebidas:", brands.length);

    if (brands.length === 0) {
      console.warn(
        "[API Brands] Nenhuma marca retornada - pode ser que não existam marcas no WordPress ou há um problema de conexão",
      );
    }

    const response = {
      brands: brands || [],
      success: true,
      count: brands.length,
    };
    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "api/woocommerce/brands/route.ts:21",
        message: "API response prepared",
        data: response,
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "B",
      }),
    }).catch(() => {});
    // #endregion
    return NextResponse.json(response);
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
