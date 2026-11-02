/**
 * Módulo NestJS das rotinas cron (Fase 9).
 *
 * 26 rotinas POST em `/api/cron/**` (Fase 11 — única borda HTTP). Todas
 * públicas (`@Public()` no controller) — guard por segredo compartilhado
 * (`x-cron-secret` = CRON_SECRET) em cada handler.
 */

import { Module } from "@nestjs/common";
import { CronController } from "./cron.controller";

@Module({
  controllers: [CronController],
})
export class CronModule {}
