/**
 * NestJS do domínio meu-dia (PR 7.7).
 *
 * Controller fino sobre `lib/dashboard` (`getMeuDia`). Fase 11: reservas Next removidas — Nest é a única borda HTTP deste prefixo.
 */

import { Controller, Get } from "@nestjs/common";
import { UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import { getMeuDia } from "@backend/lib/dashboard/repository";

@Controller("api/painel/meu-dia")
export class MeuDiaController {
  @Get()
  async obter() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return getMeuDia();
  }
}
