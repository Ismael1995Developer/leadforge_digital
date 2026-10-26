/**
 * Módulo NestJS do domínio templates (PR 6.2).
 * Só registra o controller fino; a regra permanece em `lib/templates`.
 */

import { Module } from "@nestjs/common";
import { TemplatesController } from "./templates.controller";

@Module({
  controllers: [TemplatesController],
})
export class TemplatesModule {}
