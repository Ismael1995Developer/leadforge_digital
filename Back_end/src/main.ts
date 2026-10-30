/**
 * Entrada do backend NestJS.
 *
 * Local (`npm run dev:api`): escuta em 127.0.0.1 (padrão).
 * Container (Fase 10): `NEST_HOST=0.0.0.0` — tráfego só pela rede interna
 * do compose; o Next desvia prefixos via `API_NEST_*` (rewrites no build).
 */

import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";
import { configurarHttp } from "./http-config";

async function iniciar(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ["error", "warn"],
  });
  configurarHttp(app);
  // No container o node é o PID 1 (`entrypoint.api.sh`) e ignoraria o
  // SIGTERM do `docker stop`/Watchtower até o SIGKILL de 10 s.
  app.enableShutdownHooks();
  const porta = Number(process.env.NEST_PORT ?? 4000);
  const host = (process.env.NEST_HOST ?? "127.0.0.1").trim() || "127.0.0.1";
  await app.listen(porta, host);
  console.warn(`[api] NestJS ouvindo em http://${host}:${porta}`);
}

void iniciar();
