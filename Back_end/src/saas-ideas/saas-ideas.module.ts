/** Módulo NestJS da moderação de ideias do SaaS (Feature-021.5). */

import { Module } from "@nestjs/common";
import { SaasIdeasController } from "./saas-ideas.controller";

@Module({ controllers: [SaasIdeasController] })
export class SaasIdeasModule {}
