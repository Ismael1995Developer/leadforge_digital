/**
 * Saúde do backend NestJS: `/health` (processo no ar) e `/health/ready`
 * (banco respondendo). Públicas de propósito: o orquestrador consulta sem
 * credencial, e nenhuma delas expõe dado.
 */

import { Controller, Get } from "@nestjs/common";
import { prisma } from "@backend/lib/prisma";
import { ServiceUnavailableError } from "@backend/lib/api-errors";
import { Public } from "./auth.guard";

@Public()
@Controller("health")
export class HealthController {
  @Get()
  vivo() {
    return { status: "ok" };
  }

  @Get("ready")
  async pronto() {
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableError("Banco indisponível.");
    }
    return { status: "ok" };
  }
}
