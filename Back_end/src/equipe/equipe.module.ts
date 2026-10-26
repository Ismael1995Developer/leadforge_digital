/**
 * Módulo NestJS do domínio equipe (PR 7.2).
 */

import { Module } from "@nestjs/common";
import { EquipeController } from "./equipe.controller";

@Module({
  controllers: [EquipeController],
})
export class EquipeModule {}
