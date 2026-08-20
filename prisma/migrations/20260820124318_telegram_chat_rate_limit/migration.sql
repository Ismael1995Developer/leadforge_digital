-- CreateTable
CREATE TABLE "TelegramChatRateLimit" (
    "id" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "failCount" INTEGER NOT NULL DEFAULT 0,
    "windowStart" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramChatRateLimit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TelegramChatRateLimit_chatId_key" ON "TelegramChatRateLimit"("chatId");

