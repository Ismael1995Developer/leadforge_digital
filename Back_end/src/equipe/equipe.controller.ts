/**
 * NestJS do domínio equipe (PR 7.2).
 *
 * Controller fino sobre `listTeam` — lista enxuta id+nome. Rotas Next em
 * `api/painel/equipe` ficam como reserva.
 */

import { Controller, Get } from "@nestjs/common";
import { UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import { listTeam } from "@backend/lib/usuarios/repository";

@Controller("api/painel/equipe")
export class EquipeController {
  @Get()
  async listar() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    const team = await listTeam();
    return { team };
  }
}
