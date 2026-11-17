import { NextRequest, NextResponse } from "next/server";
import {
  BadRequestError,
  handleApiError,
  NotFoundError,
} from "@backend/lib/api";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import {
  clearAnnouncementImage,
  setAnnouncementImage,
} from "@backend/lib/saas-announcements/repository";
import { announcementIdSchema } from "@backend/lib/saas-announcements/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Imagem do anúncio (Feature-038.4). Master com 2FA. Fora do prefixo
 * `api/painel/saas` de propósito: o upload (multipart) é uma rota Next; o resto
 * da gestão dos anúncios é Nest. O formato é conferido pelos BYTES (PNG, JPG ou
 * WebP; SVG é recusado) e o tamanho é limitado em `setAnnouncementImage`.
 */
type Params = { params: Promise<{ id: string }> };

async function announcementId(params: Params["params"]): Promise<string> {
  const { id } = await params;
  const parsed = announcementIdSchema.safeParse(id);
  if (!parsed.success) throw new NotFoundError("anúncio inexistente");
  return parsed.data;
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireMasterAdmin();
    const id = await announcementId(params);
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new BadRequestError("Envie a imagem.");
    return NextResponse.json(
      await setAnnouncementImage(prisma, actor.id, id, file),
    );
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireMasterAdmin();
    const id = await announcementId(params);
    return NextResponse.json(
      await clearAnnouncementImage(prisma, actor.id, id),
    );
  } catch (error) {
    return handleApiError(error);
  }
}
