/**
 * Módulo NestJS do domínio arquivos (PR 7.3).
 */

import { Module } from "@nestjs/common";
import { ArquivosController } from "./arquivos.controller";

@Module({
  controllers: [ArquivosController],
})
export class ArquivosModule {}
