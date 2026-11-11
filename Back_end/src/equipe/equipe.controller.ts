/**
 * NestJS do domínio equipe (PR 7.2; Feature-017.3d).
 *
 * - `GET /api/painel/equipe`: lista enxuta id+nome de quem pode ser
 *   responsável. Desde a 017.3d filtra pelo vínculo com o tenant corrente
 *   (antes vazava usuários de outros tenants). Liberada a tenant SaaS.
 * - `/api/painel/equipe/membros`: a equipe da ORGANIZAÇÃO SaaS, gerida pelo
 *   titular (D35/D39): listar, criar conta de membro (sem convite) e
 *   ligar/desligar. Só tenant SaaS e só o titular; a agência gere usuários
 *   em `/api/painel/usuarios`, que segue igual. Criar e religar consomem
 *   assento (`users`) no `withQuota`; desligar nunca apaga nada.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from "@nestjs/common";
import { z } from "zod";
import { ForbiddenError, UnauthorizedError } from "@backend/lib/api-errors";
import { requireTenantAuth } from "@backend/lib/auth-guard";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import { countTenantSeats } from "@backend/lib/saas-quota/seats";
import { withQuota } from "@backend/lib/saas-quota/with-quota";
import { isTenantOwner } from "@backend/lib/tenant/ownership";
import {
  createTenantMember,
  isMemberReactivation,
  listTeam,
  listTenantMembers,
  setTenantMemberActive,
} from "@backend/lib/usuarios/team";
import { TenantScoped } from "../platform/auth.guard";

const novoMembroSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(200),
    password: z.string().min(8).max(200),
  })
  .strict();

const situacaoSchema = z.object({ active: z.boolean() }).strict();

/** Titular da organização SaaS. A agência não usa estas rotas. */
async function titular() {
  const auth = await requireTenantAuth();
  if (auth.kind === "agency") {
    throw new ForbiddenError("Gerencie a equipe da agência em Usuários.");
  }
  if (!(await isTenantOwner(auth.user.id, auth.scope.tenantId))) {
    throw new ForbiddenError("Só o titular da conta gerencia a equipe.");
  }
  return { userId: auth.user.id, tenantId: auth.scope.tenantId };
}

@Controller("api/painel/equipe")
export class EquipeController {
  @TenantScoped()
  @Get()
  async listar() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    const team = await listTeam();
    return { team };
  }

  @TenantScoped()
  @Get("membros")
  async membros() {
    const { tenantId } = await titular();
    return { members: await listTenantMembers(tenantId) };
  }

  @TenantScoped()
  @Post("membros")
  @HttpCode(201)
  async criarMembro(@Body() body: unknown) {
    const { tenantId } = await titular();
    const input = novoMembroSchema.parse(body);
    const user = await withQuota({
      operation: "users.add",
      measure: (tx) => countTenantSeats(tx, tenantId),
      write: (tx) => createTenantMember(tx, tenantId, input),
    });
    return { member: { id: user.id, name: user.name, email: user.email } };
  }

  @TenantScoped()
  @Patch("membros/:id")
  async situacao(@Param("id") id: string, @Body() body: unknown) {
    const { tenantId, userId } = await titular();
    const { active } = situacaoSchema.parse(body);
    // Religar um membro desligado ocupa assento de novo (D35).
    const religa = await isMemberReactivation(tenantId, id, active);
    if (religa) {
      await withQuota({
        operation: "users.add",
        measure: (tx) => countTenantSeats(tx, tenantId),
        write: (tx) => setTenantMemberActive(tenantId, userId, id, active, tx),
      });
    } else {
      await setTenantMemberActive(tenantId, userId, id, active);
    }
    return { ok: true };
  }
}
