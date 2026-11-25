/**
 * Módulo NestJS da consulta administrativa do catálogo SaaS.
 */

import { Module } from "@nestjs/common";
import { SaasCatalogController } from "./saas-catalog.controller";
import { SaasMarketplaceController } from "./saas-marketplace.controller";

@Module({
  controllers: [SaasCatalogController, SaasMarketplaceController],
})
export class SaasCatalogModule {}
