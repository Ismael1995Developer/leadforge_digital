/**
 * Módulo NestJS das rotinas cron (Fase 9).
 *
 * Espelha as 25 rotas POST de `Front_End/src/app/api/cron/**`. Todas
 * públicas (`@Public()` no controller) — guard por segredo compartilhado
 * (`x-cron-secret` = CRON_SECRET) em cada handler.
 */

import { Module } from "@nestjs/common";
import { CronController } from "./cron.controller";

@Module({
  controllers: [CronController],
})
export class CronModule {}
