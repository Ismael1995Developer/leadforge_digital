/** Módulo NestJS da Experiência do Cliente: visão geral e recuperação (Feature-057.3). */

import { Module } from "@nestjs/common";
import { SaasExperienciaController } from "./saas-experiencia.controller";

@Module({ controllers: [SaasExperienciaController] })
export class SaasExperienciaModule {}
