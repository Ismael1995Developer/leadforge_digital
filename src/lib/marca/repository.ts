import { prisma } from "@/lib/prisma";
import { getActiveSpaceId } from "@/lib/spaces/server";

const TENANT = "leadforge";
const MAX_LOGO_BYTES = 256 * 1024; // 256 KB

export async function getSpaceLogo(space: string): Promise<string | null> {
  const row = await prisma.spaceBrand.findUnique({
    where: { tenantId_space: { tenantId: TENANT, space } },
    select: { logoData: true },
  });
  return row?.logoData ?? null;
}

export async function getActiveLogo(): Promise<string | null> {
  const space = await getActiveSpaceId();
  return getSpaceLogo(space);
}

export async function upsertLogo(logoData: string): Promise<void> {
  const raw = logoData.split(",")[1] ?? "";
  const bytes = Buffer.from(raw, "base64").length;
  if (bytes > MAX_LOGO_BYTES) {
    throw new Error(
      `Logo excede o limite de ${MAX_LOGO_BYTES / 1024} KB (recebido: ${Math.round(bytes / 1024)} KB).`,
    );
  }
  if (!/^data:image\/(png|jpeg|jpg|svg\+xml|webp);base64,/.test(logoData)) {
    throw new Error("Formato inválido. Envie PNG, JPG, SVG ou WebP.");
  }

  const space = await getActiveSpaceId();
  await prisma.spaceBrand.upsert({
    where: { tenantId_space: { tenantId: TENANT, space } },
    create: { tenantId: TENANT, space, logoData },
    update: { logoData },
  });
}

export async function deleteLogo(): Promise<void> {
  const space = await getActiveSpaceId();
  await prisma.spaceBrand
    .update({
      where: { tenantId_space: { tenantId: TENANT, space } },
      data: { logoData: null },
    })
    .catch(() => {});
}
