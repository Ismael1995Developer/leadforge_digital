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
    const { status, body } = await toHttpErrorResponse(exception);
    res.status(status).json(body);
  }
}
