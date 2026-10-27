/**
 * Módulo NestJS do domínio WhatsApp (fase 9).
 *
 * Dois controllers, um módulo. A ORDEM importa: o Express registra rotas na
 * ordem dos controllers, então `WhatsappMetaController` (caminhos estáticos
 * `accounts`, `departments`, `flows`, `quick-replies`) vem ANTES de
 * `WhatsappAccountController` (dono de `:account`) — senão `:account`
 * engole os estáticos.
 */

import { Module } from "@nestjs/common";
import { WhatsappMetaController } from "./whatsapp-meta.controller";
import { WhatsappAccountController } from "./whatsapp-account.controller";

@Module({
  controllers: [
    WhatsappMetaController,
    // Por último: `:account` não pode engolir os caminhos estáticos acima.
    WhatsappAccountController,
  ],
})
export class WhatsappModule {}
