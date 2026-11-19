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
    // Feature-045.10: o tempo do SELECT 1 mede a ida e volta até o banco
    // (API e Postgres no mesmo host: deve ficar em poucos ms).
    const start = process.hrtime.bigint();
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableError("Banco indisponível.");
    }
    const dbMs = Number(process.hrtime.bigint() - start) / 1e6;
    return { status: "ok", dbMs: Math.round(dbMs * 10) / 10 };
  }
}
