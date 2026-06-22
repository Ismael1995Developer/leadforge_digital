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

/** Mapeia exceções conhecidas para respostas HTTP; o resto vira 500. */
export function handleApiError(error: unknown): NextResponse {
  if (error instanceof ZodError) {
    return NextResponse.json(
      { error: "Dados inválidos.", issues: error.issues },
      { status: 400 },
    );
  }

  if (error instanceof NotFoundError || error instanceof UnauthorizedError) {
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
