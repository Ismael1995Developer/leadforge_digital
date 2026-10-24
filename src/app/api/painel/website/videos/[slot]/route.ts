/**
 * POST/DELETE /api/painel/website/videos/[slot] — envia ou remove o arquivo
 * de vídeo de um dos 3 slots configuráveis em Comercial > Website (demo,
 * funil, tarefas). Enviado tem prioridade sobre a URL colada no mesmo slot
 * (ver lib/provaSocial/repository.ts).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { BadRequestError, handleApiError } from "@backend/lib/api";
import {
  setVideoUpload,
  removeVideoUpload,
} from "@backend/lib/provaSocial/repository";
import {
  VIDEO_UPLOAD_SLOTS,
  type VideoUploadSlot,
} from "@backend/lib/provaSocial/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slot: string }> };

function parseSlot(value: string): VideoUploadSlot {
  if (!VIDEO_UPLOAD_SLOTS.includes(value as VideoUploadSlot)) {
    throw new BadRequestError("Slot de vídeo inválido.");
  }
  return value as VideoUploadSlot;
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireAdmin();
    const slot = parseSlot((await params).slot);
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new BadRequestError("Envie um vídeo.");
    const stats = await setVideoUpload(slot, file);
    return NextResponse.json({ stats });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    await requireAdmin();
    const slot = parseSlot((await params).slot);
    const stats = await removeVideoUpload(slot);
    return NextResponse.json({ stats });
  } catch (error) {
    return handleApiError(error);
  }
}
