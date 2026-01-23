import { NextResponse } from "next/server";
import { getWooCommerceCategories } from "@/lib/woocommerce";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  // #region agent log
  fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      location: "api/categories/route.ts:7",
      message: "API route iniciada",
      data: {},
      timestamp: Date.now(),
      sessionId: "debug-session",
      runId: "run1",
      hypothesisId: "L",
    }),
  }).catch(() => {});
  // #endregion

  try {
    console.log("[API Categories] Iniciando busca de categorias...");

    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "api/categories/route.ts:12",
        message: "Chamando getWooCommerceCategories",
        data: {},
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "M",
      }),
    }).catch(() => {});
    // #endregion

    const categories = await getWooCommerceCategories();

    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "api/categories/route.ts:18",
        message: "getWooCommerceCategories retornou",
        data: {
          categoriesLength: categories.length,
          isArray: Array.isArray(categories),
          firstCategory: categories[0] || null,
        },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "N",
      }),
    }).catch(() => {});
    // #endregion

    console.log(
      "[API Categories] Categorias recebidas da função:",
      categories.length,
    );

    if (categories.length === 0) {
      console.warn(
        "[API Categories] Nenhuma categoria retornada - pode ser que não existam categorias no WordPress ou há um problema de conexão",
      );
    }

    const responseData = {
      categories: categories || [],
      success: true,
      count: categories.length,
    };

    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "api/categories/route.ts:35",
        message: "Retornando resposta JSON",
        data: responseData,
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "O",
      }),
    }).catch(() => {});
    // #endregion

    return NextResponse.json(responseData);
  } catch (error) {
    console.error("[API Categories] Erro ao buscar categorias:", error);

    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "api/categories/route.ts:45",
        message: "Erro capturado na API",
        data: {
          errorMessage:
            error instanceof Error ? error.message : "Unknown error",
          errorName: error instanceof Error ? error.name : "Unknown",
        },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "P",
      }),
    }).catch(() => {});
    // #endregion

    if (error instanceof Error) {
      console.error("[API Categories] Mensagem:", error.message);
      console.error("[API Categories] Stack:", error.stack);
    }
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Erro ao buscar categorias",
        categories: [],
        success: false,
      },
      { status: 500 },
    );
  }
}
