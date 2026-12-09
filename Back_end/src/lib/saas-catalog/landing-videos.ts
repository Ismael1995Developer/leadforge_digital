/**
 * Vídeos da landing do LegisPro. No máximo 3, só do produto erp_juridico.
 * Não lê nem grava ProvaSocialStats (vídeos do site institucional / Flow).
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { isEmbedVideoUrl, isHttpUrl } from "@backend/lib/shared/url";

export const LANDING_VIDEO_PRODUCT = "erp_juridico" as const;

type Db = PrismaClient | Prisma.TransactionClient;

const slotSchema = z.object({
  slot: z.number().int().min(1).max(3),
  title: z.string().trim().max(120),
  caption: z.string().trim().max(240),
  videoUrl: z.string().trim().max(500),
  published: z.boolean(),
});

export const landingVideosBodySchema = z
  .object({
    videos: z.array(slotSchema).max(3),
  })
  .superRefine((body, ctx) => {
    const slots = body.videos.map((video) => video.slot);
    if (new Set(slots).size !== slots.length) {
      ctx.addIssue({
        code: "custom",
        message: "Cada posição só pode aparecer uma vez.",
      });
    }
    body.videos.forEach((video, index) => {
      if (!isAllowedLandingVideoUrl(video.videoUrl)) {
        ctx.addIssue({
          code: "custom",
          message:
            "Use um link HTTPS do YouTube, do Vimeo ou um arquivo MP4/WebM.",
          path: ["videos", index, "videoUrl"],
        });
      }
      if (video.published && (!video.title || !video.videoUrl)) {
        ctx.addIssue({
          code: "custom",
          message: "Vídeo publicado precisa de título e URL.",
          path: ["videos", index],
        });
      }
    });
  });

export type LandingVideoInput = z.infer<typeof landingVideosBodySchema>;

export interface LandingVideoSlot {
  slot: number;
  title: string;
  caption: string;
  videoUrl: string;
  published: boolean;
}

export interface PublicLandingVideo {
  slot: number;
  title: string;
  caption: string;
  url: string;
}

/** Vazio é válido. Fora da allowlist, não. */
export function isAllowedLandingVideoUrl(value: string): boolean {
  if (!value) return true;
  if (!isHttpUrl(value) || !value.startsWith("https://")) return false;
  if (isEmbedVideoUrl(value)) return true;
  try {
    return /\.(mp4|webm)$/i.test(new URL(value).pathname);
  } catch {
    return false;
  }
}

function emptySlots(): LandingVideoSlot[] {
  return [1, 2, 3].map((slot) => ({
    slot,
    title: "",
    caption: "",
    videoUrl: "",
    published: false,
  }));
}

async function legisproProductId(db: Db): Promise<string | null> {
  const product = await db.saasProduct.findUnique({
    where: { key: LANDING_VIDEO_PRODUCT },
    select: { id: true },
  });
  return product?.id ?? null;
}

/** Três posições para o formulário. `null` se o produto não for o LegisPro. */
export async function getLandingVideoEditor(
  db: Db,
  productKey: string,
): Promise<LandingVideoSlot[] | null> {
  if (productKey !== LANDING_VIDEO_PRODUCT) return null;
  const productId = await legisproProductId(db);
  if (!productId) return null;
  const rows = await db.saasLandingVideo.findMany({
    where: { productId },
    orderBy: { slot: "asc" },
  });
  return emptySlots().map((slot) => {
    const row = rows.find((item) => item.slot === slot.slot);
    if (!row) return slot;
    return {
      slot: row.slot,
      title: row.title,
      caption: row.caption,
      videoUrl: row.videoUrl,
      published: row.published,
    };
  });
}

/** Grava as três posições. Posição omitida fica vazia e despublicada. */
export async function saveLandingVideos(
  db: Db,
  productKey: string,
  input: LandingVideoInput,
): Promise<LandingVideoSlot[] | null> {
  if (productKey !== LANDING_VIDEO_PRODUCT) return null;
  const productId = await legisproProductId(db);
  if (!productId) return null;
  const bySlot = new Map(input.videos.map((video) => [video.slot, video]));
  for (const slot of [1, 2, 3]) {
    const video = bySlot.get(slot);
    const data = {
      title: video?.title ?? "",
      caption: video?.caption ?? "",
      videoUrl: video?.videoUrl ?? "",
      published: video?.published ?? false,
    };
    await db.saasLandingVideo.upsert({
      where: { productId_slot: { productId, slot } },
      create: { productId, slot, ...data },
      update: data,
    });
  }
  return getLandingVideoEditor(db, productKey);
}

/** Só vídeos publicados, com URL ainda permitida. Sem linha, lista vazia. */
export async function listPublicLandingVideos(
  db: Db,
): Promise<PublicLandingVideo[]> {
  const productId = await legisproProductId(db);
  if (!productId) return [];
  const rows = await db.saasLandingVideo.findMany({
    where: { productId, published: true },
    orderBy: { slot: "asc" },
    take: 3,
  });
  return rows.flatMap((row) => {
    if (
      !row.title ||
      !row.videoUrl ||
      !isAllowedLandingVideoUrl(row.videoUrl)
    ) {
      return [];
    }
    return [
      {
        slot: row.slot,
        title: row.title,
        caption: row.caption,
        url: row.videoUrl,
      },
    ];
  });
}
