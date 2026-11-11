/**
 * Módulo NestJS dos cupons de desconto de plano do SaaS (Feature-020.4).
 */

import { Module } from "@nestjs/common";
import { SaasCouponsController } from "./saas-coupons.controller";

@Module({
  controllers: [SaasCouponsController],
})
export class SaasCouponsModule {}
