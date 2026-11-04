/**
 * Módulo NestJS dos canais de atendimento além do WhatsApp (Feature-010).
 * Hoje só a conta do Telegram via QR; inbox e envio genéricos entram nas
 * etapas seguintes.
 */

import { Module } from "@nestjs/common";
import { TelegramAccountController } from "./telegram-account.controller";
import { TelegramInboxController } from "./telegram-inbox.controller";

@Module({
  controllers: [TelegramAccountController, TelegramInboxController],
})
export class CanaisModule {}
