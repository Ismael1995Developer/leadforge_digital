-- Vídeos da landing do LegisPro. Tabela nova, sem alterar preços nem a prova social do site.
CREATE TABLE "SaasLandingVideo" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "slot" INTEGER NOT NULL,
  "title" TEXT NOT NULL DEFAULT '',
  "caption" TEXT NOT NULL DEFAULT '',
  "videoUrl" TEXT NOT NULL DEFAULT '',
  "published" BOOLEAN NOT NULL DEFAULT false,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasLandingVideo_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasLandingVideo_slot_range" CHECK ("slot" >= 1 AND "slot" <= 3),
  CONSTRAINT "SaasLandingVideo_title_len" CHECK (char_length("title") <= 120),
  CONSTRAINT "SaasLandingVideo_caption_len" CHECK (char_length("caption") <= 240),
  CONSTRAINT "SaasLandingVideo_url_len" CHECK (char_length("videoUrl") <= 500)
);
CREATE UNIQUE INDEX "SaasLandingVideo_productId_slot_key" ON "SaasLandingVideo"("productId", "slot");
ALTER TABLE "SaasLandingVideo" ADD CONSTRAINT "SaasLandingVideo_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
