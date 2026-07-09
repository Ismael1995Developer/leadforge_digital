/**
 * Helpers compartilhados das rotas de API do painel (LeadForge OS).
 * Centraliza as classes de erro e o mapeamento erro → resposta HTTP, para que
 * cada route handler só precise de `try { ... } catch (e) { return handleApiError(e); }`.
 */

import { NextResponse } from "next/server";
import { ZodError } from "zod";

/** Recurso inexistente → HTTP 404. */
export class NotFoundError extends Error {
  status = 404;
  constructor(message = "Recurso não encontrado") {
    super(message);
    this.name = "NotFoundError";
  }
}

/** Sessão ausente/ inválida → HTTP 401. */
export class UnauthorizedError extends Error {
  status = 401;
  constructor(message = "Não autenticado") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

/** Sem permissão (autenticado, mas sem acesso) → HTTP 403. */
export class ForbiddenError extends Error {
  status = 403;
  constructor(message = "Acesso negado") {
    super(message);
    this.name = "ForbiddenError";
  }
}

/** Conflito (ex.: e-mail já cadastrado) → HTTP 409. */
export class ConflictError extends Error {
  status = 409;
  constructor(message = "Registro em conflito") {
    super(message);
    this.name = "ConflictError";
  }
}

/** Requisição inválida → HTTP 400. */
export class BadRequestError extends Error {
  status = 400;
  constructor(message = "Requisição inválida") {
    super(message);
    this.name = "BadRequestError";
  }
}

/** Integração externa desligada/indisponível (ex.: sem chave de API) → HTTP 503. */
export class ServiceUnavailableError extends Error {
  status = 503;
  constructor(message = "Serviço indisponível") {
    super(message);
    this.name = "ServiceUnavailableError";
  }
}

/** Mapeia exceções conhecidas para respostas HTTP; o resto vira 500. */
export function handleApiError(error: unknown): NextResponse {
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
    error instanceof ServiceUnavailableError
  ) {
    return NextResponse.json(
      { error: error.message },
      { status: error.status },
    );
  }

  console.error("[api] erro não tratado:", error);
  return NextResponse.json(
    { error: "Erro interno do servidor." },
    { status: 500 },
  );
}
