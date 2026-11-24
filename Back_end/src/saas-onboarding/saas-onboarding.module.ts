/** Módulo NestJS da gestão do onboarding SaaS (Feature-052.3). */

import { Module } from "@nestjs/common";
import { SaasOnboardingController } from "./saas-onboarding.controller";

@Module({ controllers: [SaasOnboardingController] })
export class SaasOnboardingModule {}
