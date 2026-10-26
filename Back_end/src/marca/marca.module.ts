/**
 * Módulo NestJS do domínio marca (PR 6.3).
 */

import { Module } from "@nestjs/common";
import { MarcaController } from "./marca.controller";

@Module({
  controllers: [MarcaController],
})
export class MarcaModule {}
