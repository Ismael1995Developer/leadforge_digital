/**
 * Módulo NestJS da gestão de anúncios do SaaS (Feature-019.6).
 */

import { Module } from "@nestjs/common";
import { SaasAnnouncementsController } from "./saas-announcements.controller";

@Module({
  controllers: [SaasAnnouncementsController],
})
export class SaasAnnouncementsModule {}
