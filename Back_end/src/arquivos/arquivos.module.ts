/**
 * Módulo NestJS do domínio arquivos (PR 7.3).
 */

import { Module } from "@nestjs/common";
import { ArquivosController } from "./arquivos.controller";
import { ArquivosItensController } from "./arquivos-itens.controller";

@Module({
  // 017.4b: `itens` é estático sob /api/painel/arquivos — antes do `:id`.
  controllers: [ArquivosItensController, ArquivosController],
})
export class ArquivosModule {}
