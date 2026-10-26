/**
 * Módulo NestJS do domínio planejamentos (PR 8.x).
 */

import { Module } from "@nestjs/common";
import { PlanejamentosController } from "./planejamentos.controller";

@Module({
  controllers: [PlanejamentosController],
})
export class PlanejamentosModule {}
