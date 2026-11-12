/** Módulo NestJS da base de conhecimento do SaaS (Feature-021.2). */

import { Module } from "@nestjs/common";
import { SaasHelpController } from "./saas-help.controller";

@Module({ controllers: [SaasHelpController] })
export class SaasHelpModule {}
