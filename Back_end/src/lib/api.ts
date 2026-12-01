/**
 * Helpers compartilhados das rotas de API do painel (LeadForge OS).
 * Centraliza o mapeamento erro → resposta HTTP, para que cada route handler
 * só precise de `try { ... } catch (e) { return handleApiError(e); }`.
 *
 * As classes de erro (`NotFoundError` etc.) foram extraídas para
 * `api-errors.ts` (Fase 7.4) — reexportadas abaixo só para nenhuma das ~244
 * rotas precisar trocar de import. Motivo da extração: código isomórfico
 * (`precifica/motor.ts`/`catalogo.ts`, usados também em componente
 * `"use client"` para pré-visualização) importa só as classes; se elas
 * continuassem neste arquivo, importar uma classe puxaria `logError`
 * (Node-only — usa `fs`/Prisma) junto, e quebraria o bundle do client
 * ("Module not found: Can't resolve 'fs'").
 */

import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { logError } from "@backend/lib/observability/logger";
import { resolveClientIp } from "@backend/lib/security/client-ip";
import {
  NotFoundError,
  UnauthorizedError,
  ForbiddenError,
  ConflictError,
  PlanLimitError,
  BadRequestError,
  ServiceUnavailableError,
  TooManyRequestsError,
} from "@backend/lib/api-errors";

export {
  NotFoundError,
  UnauthorizedError,
  ForbiddenError,
  ConflictError,
  PlanLimitError,
  BadRequestError,
  ServiceUnavailableError,
  TooManyRequestsError,
};

/** Resposta de erro sem dependência de framework (status + corpo JSON). */
export interface HttpErrorResponse {
  status: number;
  /** `code` só em erro de plano SaaS (`PLAN_LIMIT`/`PLAN_READ_ONLY`). */
  body: { error: string; issues?: unknown; code?: string };
}

/**
 * Mapeia exceções conhecidas para respostas HTTP; o resto vira 500.
 *
 * Neutro de framework: o Next embrulha em `NextResponse` (`handleApiError`) e
 * o backend NestJS usa o mesmo mapeamento — um formato de resposta só.
 *
 * Erro NÃO mapeado (branch 500) é registrado no log técnico central
 * (`TechnicalLogEvent`, via `logError`) — erro de negócio esperado (Zod ou
 * qualquer uma das classes acima) não gera log técnico, só a resposta HTTP
 * de sempre. `logError` nunca lança (contrato de `Back_end/src/lib/observability/`);
 * o `try/catch` aqui é defesa adicional para garantir que a resposta 500
 * original sai mesmo que essa garantia falhe no futuro.
 */
export async function toHttpErrorResponse(
  error: unknown,
): Promise<HttpErrorResponse> {
  if (error instanceof ZodError) {
    return {
      status: 400,
      body: { error: "Dados inválidos.", issues: error.issues },
    };
  }

  if (
    error instanceof NotFoundError ||
    error instanceof UnauthorizedError ||
    error instanceof ForbiddenError ||
    error instanceof ConflictError ||
    error instanceof BadRequestError ||
    error instanceof ServiceUnavailableError ||
    error instanceof TooManyRequestsError
  ) {
    return {
      status: error.status,
      body:
        error instanceof PlanLimitError
          ? { error: error.message, code: error.code }
          : { error: error.message },
    };
  }

  const isError = error instanceof Error;
  try {
    await logError({
      scope: "api",
      action: "unhandled-error",
      statusCode: 500,
      error,
      message: isError ? undefined : "Exceção não padrão lançada.",
      metadata: isError ? undefined : { thrown: error },
    });
  } catch {
    // logError nunca deveria lançar — se lançar mesmo assim, a resposta de
    // erro original não pode ser derrubada por causa disso.
  }

  return { status: 500, body: { error: "Erro interno do servidor." } };
}

/** Versão para route handlers do Next — mesmo mapeamento, mesma resposta. */
export async function handleApiError(error: unknown): Promise<NextResponse> {
  const { status, body } = await toHttpErrorResponse(error);
  return NextResponse.json(body, { status });
}

/**
 * IP do cliente para trilha de auditoria (aceite, assinatura) e rate limit.
 * Só o contrato `TRUSTED_PROXY` decide qual cabeçalho vale
 * (`lib/security/client-ip.ts`, SEC-009); sem origem validável, `unknown`.
 */
export function getClientIp(
  req: Pick<Request, "headers">,
  env: { TRUSTED_PROXY?: string; NODE_ENV?: string } = process.env,
): string {
  return resolveClientIp(req.headers, env) ?? "unknown";
}
