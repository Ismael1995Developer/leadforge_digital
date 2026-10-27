/**
 * Módulo NestJS do domínio prospect (Fase 9).
 */

import { Module } from "@nestjs/common";
import { ProspectController } from "./prospect.controller";

@Module({
  controllers: [ProspectController],
})
export class ProspectModule {}
