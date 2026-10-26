/**
 * NestJS do domínio meu-dia (PR 7.7).
 *
 * Controller fino sobre `lib/dashboard` (`getMeuDia`). Rotas Next ficam reserva.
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
