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
import { logError } from "@/lib/observability/logger";
import {
  NotFoundError,
  UnauthorizedError,
  ForbiddenError,
  ConflictError,
  BadRequestError,
  ServiceUnavailableError,
  TooManyRequestsError,
} from "@/lib/api-errors";

export {
  NotFoundError,
  UnauthorizedError,
  ForbiddenError,
  ConflictError,
  BadRequestError,
  ServiceUnavailableError,
  TooManyRequestsError,
};

/**
 * Mapeia exceções conhecidas para respostas HTTP; o resto vira 500.
 *
 * Erro NÃO mapeado (branch 500) é registrado no log técnico central
 * (`TechnicalLogEvent`, via `logError`) — erro de negócio esperado (Zod ou
 * qualquer uma das classes acima) não gera log técnico, só a resposta HTTP
 * de sempre. `logError` nunca lança (contrato de `src/lib/observability/`);
 * o `try/catch` aqui é defesa adicional para garantir que a resposta 500
 * original sai mesmo que essa garantia falhe no futuro.
 */
export async function handleApiError(error: unknown): Promise<NextResponse> {
  if (error instanceof ZodError) {
    return NextResponse.json(
      { error: "Dados inválidos.", issues: error.issues },
      { status: 400 },
    );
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
    return NextResponse.json(
      { error: error.message },
      { status: error.status },
    );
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

  return NextResponse.json(
    { error: "Erro interno do servidor." },
    { status: 500 },
  );
}
