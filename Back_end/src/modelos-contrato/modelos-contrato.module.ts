/**
 * Módulo NestJS do domínio modelos-contrato (PR 8.2).
 */

import { Module } from "@nestjs/common";
import { ModelosContratoController } from "./modelos-contrato.controller";

@Module({
  controllers: [ModelosContratoController],
})
export class ModelosContratoModule {}
