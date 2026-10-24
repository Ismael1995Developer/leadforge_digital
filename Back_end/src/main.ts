/**
 * Entrada do backend NestJS. Nesta fase roda só localmente (`npm run
 * dev:api`), sem tráfego de produção: o app Next continua atendendo tudo.
 * Escuta só em 127.0.0.1 — exposição pública só pelo roteamento da fase de
 * infraestrutura.
 */

import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

async function iniciar(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    logger: ["error", "warn"],
  });
  app.getHttpAdapter().getInstance().disable("x-powered-by");
  const porta = Number(process.env.NEST_PORT ?? 4000);
  await app.listen(porta, "127.0.0.1");
  console.warn(`[api] NestJS ouvindo em http://127.0.0.1:${porta}`);
}

void iniciar();
