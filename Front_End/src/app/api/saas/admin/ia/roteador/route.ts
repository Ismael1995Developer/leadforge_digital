import { NextRequest } from "next/server";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import {
  addRouterModel,
  searchRouterModels,
} from "@backend/lib/saas-ai/router";
import { guardMutation, ok } from "../../../assinaturas/respond";
import { aiResponse } from "../../../ia/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Busca modelos no roteador, com o preço em reais já calculado (027.4). */
export async function GET(req: NextRequest) {
  try {
    await requireMasterAdmin();
    const q = req.nextUrl.searchParams.get("q") ?? "";
    return ok({ models: await searchRouterModels(q) });
  } catch (error) {
    return aiResponse(error);
  }
}

/** Coloca um modelo do roteador no catálogo; o preço vem do roteador, nunca do corpo. */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireMasterAdmin();
    const body = await req.json().catch(() => null);
    return ok({ model: await addRouterModel(body, me.id) });
  } catch (error) {
    return aiResponse(error);
  }
}
