/**
 * Módulo NestJS do domínio logos-clientes (PR 6.4).
 */

import { Module } from "@nestjs/common";
import { LogosClientesController } from "./logos-clientes.controller";

@Module({
  controllers: [LogosClientesController],
})
export class LogosClientesModule {}
