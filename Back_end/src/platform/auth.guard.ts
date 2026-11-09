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
import { requireAuth } from "@backend/lib/auth-guard";

export const ROTA_PUBLICA = "leadforge:rota-publica";

/** Marca a rota (ou o controller inteiro) como pública. */
export const Public = () => SetMetadata(ROTA_PUBLICA, true);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const publica = this.reflector.getAllAndOverride<boolean>(ROTA_PUBLICA, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (publica) return true;
    // Lança UnauthorizedError (401) — o filtro global responde no formato de
    // sempre. `requireAuth` também exige identidade da agência (Bug-021, I.2):
    // nenhuma rota Nest serve conta SaaS; cadastro, 2FA, Hub e assinaturas são
    // rotas Next (`requireAccountAuth`) e não passam por este guard.
    await requireAuth();
    return true;
  }
}
