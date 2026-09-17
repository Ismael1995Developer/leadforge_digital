-- CreateEnum
CREATE TYPE "TicketWorkImpact" AS ENUM ('BLOCKED', 'LIMITED', 'CAN_WAIT');

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN     "protocol" TEXT,
ADD COLUMN     "protocolSeq" INTEGER,
ADD COLUMN     "protocolYear" INTEGER,
ADD COLUMN     "workImpact" "TicketWorkImpact";

-- CreateTable
CREATE TABLE "TicketAttachment" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TicketAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TicketAttachment_ticketId_idx" ON "TicketAttachment"("ticketId");

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_tenantId_protocolYear_protocolSeq_key" ON "Ticket"("tenantId", "protocolYear", "protocolSeq");

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_tenantId_protocol_key" ON "Ticket"("tenantId", "protocol");

-- AddForeignKey
ALTER TABLE "TicketAttachment" ADD CONSTRAINT "TicketAttachment_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

