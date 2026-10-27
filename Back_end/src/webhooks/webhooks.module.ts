/**
 * Módulo NestJS dos webhooks externos (Fase 9).
 *
 * Dois controllers num só módulo:
 * - WebhooksController: `api/webhooks` (n8n, telegram)
 * - WhatsappWebhooksController: `api/whatsapp-webhooks` (flow-message, wa-sync)
 */

import { Module } from "@nestjs/common";
import { WebhooksController } from "./webhooks.controller";
import { WhatsappWebhooksController } from "./whatsapp-webhooks.controller";

@Module({
  controllers: [WebhooksController, WhatsappWebhooksController],
})
export class WebhooksModule {}
