/**
 * Módulo NestJS da consulta administrativa do catálogo SaaS.
 */

import { Module } from "@nestjs/common";
import { SaasCatalogController } from "./saas-catalog.controller";

@Module({
  controllers: [SaasCatalogController],
})
export class SaasCatalogModule {}
