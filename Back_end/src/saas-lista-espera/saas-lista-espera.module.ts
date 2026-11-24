/** Módulo NestJS da gestão da lista de espera SaaS (Feature-055.3). */

import { Module } from "@nestjs/common";
import { SaasListaEsperaController } from "./saas-lista-espera.controller";

@Module({ controllers: [SaasListaEsperaController] })
export class SaasListaEsperaModule {}
