import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { BadRequestError, handleApiError } from "@backend/lib/api";
import {
  setClientCaseImage,
  removeClientCaseImage,
} from "@backend/lib/clientes/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST /api/painel/clientes/[id]/case-imagem — envia (substitui) a foto de case. */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new BadRequestError("Envie uma imagem.");
    }
    const client = await setClientCaseImage(id, file);
    return NextResponse.json({ client });
  } catch (error) {
    return handleApiError(error);
  }
}

/** DELETE /api/painel/clientes/[id]/case-imagem — remove a foto de case. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const client = await removeClientCaseImage(id);
    return NextResponse.json({ client });
  } catch (error) {
    return handleApiError(error);
  }
}
