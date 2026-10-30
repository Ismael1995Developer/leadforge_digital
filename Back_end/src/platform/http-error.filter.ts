/**
 * Filtro global: toda exceção vira a MESMA resposta do Next
 * (`toHttpErrorResponse`, PR 3.2) — um formato de erro só no sistema.
 *
 * Exceções do próprio NestJS (rota inexistente, método não permitido) mantêm
 * o status delas, no formato `{ error }`, sem cair no 500 genérico.
 */

import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
} from "@nestjs/common";
import type { Response } from "express";
import { toHttpErrorResponse } from "@backend/lib/api";

@Catch()
export class HttpErrorFilter implements ExceptionFilter {
  async catch(exception: unknown, host: ArgumentsHost): Promise<void> {
    const res = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) {
      res.status(exception.getStatus()).json({ error: exception.message });
      return;
    }
    // Recusa do body-parser (corpo acima do teto, JSON malformado) já traz o
    // 4xx certo; sem isto virava 500 "unhandled-error" no log (Bug-005).
    if (isBodyParserError(exception)) {
      res.status(exception.status).json({ error: exception.message });
      return;
    }
    const { status, body } = await toHttpErrorResponse(exception);
    res.status(status).json(body);
  }
}

/** Erro `http-errors` do body-parser: `type` próprio, 4xx e `expose`. */
function isBodyParserError(
  exception: unknown,
): exception is Error & { status: number } {
  if (!(exception instanceof Error)) return false;
  const e = exception as Error & {
    status?: unknown;
    type?: unknown;
    expose?: unknown;
  };
  return (
    typeof e.type === "string" &&
    e.expose === true &&
    typeof e.status === "number" &&
    e.status >= 400 &&
    e.status < 500
  );
}
