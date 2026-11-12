/** Módulo NestJS das indicações e afiliados do SaaS (Feature-021.6). */

import { Module } from "@nestjs/common";
import { SaasReferralController } from "./saas-referral.controller";

@Module({ controllers: [SaasReferralController] })
export class SaasReferralModule {}
