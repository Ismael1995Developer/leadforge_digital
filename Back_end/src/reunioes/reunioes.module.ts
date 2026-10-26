/**
 * Módulo NestJS do domínio reunioes (PR 7.6).
 */

import { Module } from "@nestjs/common";
import { ReunioesController } from "./reunioes.controller";

@Module({
  controllers: [ReunioesController],
})
export class ReunioesModule {}
