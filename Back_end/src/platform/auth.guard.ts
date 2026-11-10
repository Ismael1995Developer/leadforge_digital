/**
 * Guard GLOBAL do backend NestJS: nega por padrão.
 *
 * Toda rota exige o mesmo `requireAuth` do domínio (sessão do painel ou
 * chave de API de agente, com limite por chave), salvo a marcada com
 * `@Public()` — rota pública é decisão explícita, nunca esquecimento
 * (CLAUDE.md). Permissões mais finas (admin, dono, financeiro) continuam nos
 * guards do domínio, chamados pelo handler, como no Next.
 */

import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { requireAuth, requireTenantAuth } from "@backend/lib/auth-guard";
import { markTenantScope } from "@backend/lib/tenant/scope-store";

export const ROTA_PUBLICA = "leadforge:rota-publica";
export const ROTA_TENANT = "leadforge:rota-tenant";

/** Marca a rota (ou o controller inteiro) como pública. */
export const Public = () => SetMetadata(ROTA_PUBLICA, true);

/**
 * Libera o HANDLER a conta de tenant SaaS (Bug-021, I.3). Só método: a marca
 * é lida em `getHandler()`, nunca na classe, e o tipo recusa uso em classe.
 * Cada uso entra em `Back_end/infra/rotas-tenant-scoped.txt` e passa pela
 * trava `test/tenant-scope.arch.test.ts`. Não concede privilégio: guards
 * finos (`requireAdmin`…) no handler continuam negando tenant.
 */
export const TenantScoped = (): MethodDecorator => (alvo, chave, descritor) =>
  SetMetadata(ROTA_TENANT, true)(alvo, chave, descritor);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const publica = this.reflector.getAllAndOverride<boolean>(ROTA_PUBLICA, [
      context.getHandler(),
      context.getClass(),
    ]);
    // Só o handler: marca na classe não libera nada (T3).
    const tenantScoped =
      this.reflector.get<boolean>(ROTA_TENANT, context.getHandler()) === true;
    if (publica && tenantScoped) {
      // Configuração contraditória: falha fechada, nunca abre.
      throw new Error("Rota não pode ser pública e liberada a tenant SaaS.");
    }
    if (publica) return true;
    if (tenantScoped) {
      // Rota liberada (I.3): agência passa como sempre; tenant SaaS por
      // sessão passa com o escopo do classificador, gravado no contexto
      // desta requisição para `getCurrentTenantId`/`getActiveSpaceId`.
      const auth = await requireTenantAuth();
      if (auth.kind === "tenant") markTenantScope(auth.scope);
      return true;
    }
    // Lança UnauthorizedError (401) — o filtro global responde no formato de
    // sempre. `requireAuth` também exige identidade da agência (Bug-021, I.2):
    // rota sem `@TenantScoped()` não serve conta SaaS; cadastro, 2FA, Hub e
    // assinaturas são rotas Next (`requireAccountAuth`) e não passam por aqui.
    await requireAuth();
    return true;
  }
}
