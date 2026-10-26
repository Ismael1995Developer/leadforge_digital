/**
 * Módulo NestJS do domínio jornada (PR 7.7).
 */

import { Module } from "@nestjs/common";
import { JornadaController } from "./jornada.controller";

@Module({
  controllers: [JornadaController],
})
export class JornadaModule {}
