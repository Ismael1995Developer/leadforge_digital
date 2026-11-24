/** Módulo NestJS dos comunicados ao cliente SaaS (Feature-053.2). */

import { Module } from "@nestjs/common";
import { SaasComunicadosController } from "./saas-comunicados.controller";

@Module({ controllers: [SaasComunicadosController] })
export class SaasComunicadosModule {}
