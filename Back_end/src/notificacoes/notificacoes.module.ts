/**
 * Módulo NestJS do domínio Notificações — primeiro domínio migrado (PR 5.1).
 * Só registra o controller fino; a regra permanece em `lib/notificacoes`.
 */

import { Module } from "@nestjs/common";
import { NotificacoesController } from "./notificacoes.controller";

@Module({
  controllers: [NotificacoesController],
})
export class NotificacoesModule {}
