/**
 * Módulo NestJS do domínio tarefas (PR 7.8).
 */

import { Module } from "@nestjs/common";
import { TarefasController } from "./tarefas.controller";
import { TarefasItensController } from "./tarefas-itens.controller";

@Module({
  // 017.4a: `itens` é estático sob /api/painel/tarefas — antes do `:id`.
  controllers: [TarefasItensController, TarefasController],
})
export class TarefasModule {}
