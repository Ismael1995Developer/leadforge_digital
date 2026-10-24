import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { BadRequestError, handleApiError } from "@backend/lib/api";
import {
  listClientLogos,
  createClientLogo,
} from "@backend/lib/clientLogos/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/logos-clientes — lista completa (ativos e inativos). */
export async function GET() {
  try {
    await requireAuth();
    const logos = await listClientLogos();
    return NextResponse.json({ logos });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/logos-clientes — envia um novo logo (multipart: nome + file). */
export async function POST(req: NextRequest) {
  try {
    await requireAuth();
    const form = await req.formData();
    const file = form.get("file");
    const nome = form.get("nome");
    if (!(file instanceof File)) throw new BadRequestError("Envie uma imagem.");
    if (typeof nome !== "string" || !nome.trim()) {
      throw new BadRequestError("Informe o nome do cliente.");
    }
    const logo = await createClientLogo(nome, file);
    return NextResponse.json({ logo }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
