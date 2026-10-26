/**
 * Módulo NestJS do domínio propostas (fase 8).
 */

import { Module } from "@nestjs/common";
import { PropostasController } from "./propostas.controller";

@Module({
  controllers: [PropostasController],
})
export class PropostasModule {}
