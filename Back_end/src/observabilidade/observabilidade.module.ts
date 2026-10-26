/**
 * Módulo NestJS do domínio observabilidade (PR 7.9).
 */

import { Module } from "@nestjs/common";
import { ObservabilidadeController } from "./observabilidade.controller";

@Module({
  controllers: [ObservabilidadeController],
})
export class ObservabilidadeModule {}
