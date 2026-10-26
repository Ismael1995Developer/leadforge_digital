/**
 * Módulo NestJS do domínio meu-dia (PR 7.7).
 */

import { Module } from "@nestjs/common";
import { MeuDiaController } from "./meu-dia.controller";

@Module({
  controllers: [MeuDiaController],
})
export class MeuDiaModule {}
