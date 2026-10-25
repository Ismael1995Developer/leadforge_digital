/**
 * Módulo NestJS do domínio checklist-templates (PR 6.1).
 * Só registra o controller fino; a regra permanece em `lib/checklist-templates`.
 */

import { Module } from "@nestjs/common";
import { ChecklistTemplatesController } from "./checklist-templates.controller";

@Module({
  controllers: [ChecklistTemplatesController],
})
export class ChecklistTemplatesModule {}
