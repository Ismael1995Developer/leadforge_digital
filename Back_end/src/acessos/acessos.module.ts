/**
 * Módulo NestJS do domínio acessos / Cofre (PR 7.4).
 */

import { Module } from "@nestjs/common";
import { AcessosController } from "./acessos.controller";

@Module({
  controllers: [AcessosController],
})
export class AcessosModule {}
