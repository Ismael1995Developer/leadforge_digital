/**
 * Módulo NestJS do domínio precifica (fase 8).
 */

import { Module } from "@nestjs/common";
import { PrecificaController } from "./precifica.controller";

@Module({
  controllers: [PrecificaController],
})
export class PrecificaModule {}
