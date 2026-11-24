/** Módulo NestJS da gestão das pesquisas NPS (Feature-054.2). */

import { Module } from "@nestjs/common";
import { SaasPesquisasController } from "./saas-pesquisas.controller";

@Module({ controllers: [SaasPesquisasController] })
export class SaasPesquisasModule {}
