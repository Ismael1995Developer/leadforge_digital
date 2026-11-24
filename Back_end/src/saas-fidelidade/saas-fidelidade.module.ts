/** Módulo NestJS da gestão da fidelidade SaaS (Feature-056.3). */

import { Module } from "@nestjs/common";
import { SaasFidelidadeController } from "./saas-fidelidade.controller";

@Module({ controllers: [SaasFidelidadeController] })
export class SaasFidelidadeModule {}
