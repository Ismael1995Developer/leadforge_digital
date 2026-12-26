/** Módulo NestJS dos convênios do SaaS (Feature-078). */

import { Module } from "@nestjs/common";
import { SaasAgreementsController } from "./saas-agreements.controller";

@Module({
  controllers: [SaasAgreementsController],
})
export class SaasAgreementsModule {}
