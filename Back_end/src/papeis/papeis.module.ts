/**
 * Módulo NestJS do domínio papeis (PR 7.1).
 */

import { Module } from "@nestjs/common";
import { PapeisController } from "./papeis.controller";

@Module({
  controllers: [PapeisController],
})
export class PapeisModule {}
