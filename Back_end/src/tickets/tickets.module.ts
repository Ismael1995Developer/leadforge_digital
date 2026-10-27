/**
 * Módulo NestJS do domínio Tickets (Fase 9).
 *
 * Todos os controllers compartilham o prefixo `api/painel/tickets`. A ORDEM
 * importa: o Express casa na ordem de registro, então o config controller
 * (rotas estáticas: `fila`, `aprovadores`, `avisos`, `encerramento-automatico`,
 * `sla`) vem ANTES do controller base (`:id` e sub-recursos).
 */

import { Module } from "@nestjs/common";
import { TicketsConfigController } from "./tickets-config.controller";
import { TicketsController } from "./tickets.controller";

@Module({
  controllers: [TicketsConfigController, TicketsController],
})
export class TicketsModule {}
