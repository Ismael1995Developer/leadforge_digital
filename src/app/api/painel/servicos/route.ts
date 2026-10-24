import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listServices,
  createService,
  getComercialStats,
} from "@backend/lib/comercial/repository";
import { createServiceSchema } from "@backend/lib/comercial/validation";
import type { ServiceType } from "@backend/lib/comercial/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID_TYPES: ServiceType[] = [
  "RECURRING",
  "SETUP",
  "ONE_OFF",
  "CONSULTING",
  "MAINTENANCE",
];

/** GET /api/painel/servicos — lista de serviços do espaço + estatísticas. */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim() || undefined;
    const typeParam = searchParams.get("type");
    const type = VALID_TYPES.includes(typeParam as ServiceType)
      ? (typeParam as ServiceType)
      : undefined;

    const [services, stats] = await Promise.all([
      listServices({ q, type }),
      getComercialStats(),
    ]);
    return NextResponse.json({ services, stats });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/servicos — cria um serviço. */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();
    const parsed = createServiceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const service = await createService(parsed.data, user.id);
    return NextResponse.json({ service }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
