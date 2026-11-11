/**
 * Classes de erro compartilhadas entre rotas de API e código ISOMÓRFICO
 * (server + client) — ex.: `precifica/motor.ts`/`catalogo.ts`, reaproveitados
 * tanto no cálculo/validação server-side quanto na pré-visualização ao vivo
 * no navegador (`ServicoForm.tsx` e outros componentes `"use client"`).
 *
 * Por isso este arquivo não pode importar NADA server-only (Prisma, `fs`, o
 * logger de observabilidade) — só `Error` puro. `handleApiError` (que precisa
 * do logger) fica em `api.ts`, que reexporta estas classes daqui para as
 * ~244 rotas não precisarem trocar de import.
 */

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

/**
 * Limite do plano SaaS (Feature-017.3) → HTTP 409, com `code` no corpo para a
 * tela distinguir teto atingido (`PLAN_LIMIT`) de módulo só leitura
 * (`PLAN_READ_ONLY`). É um `ConflictError`: quem já trata 409 continua igual.
 */
export class PlanLimitError extends ConflictError {
  readonly code: "PLAN_LIMIT" | "PLAN_READ_ONLY";
  constructor(
    code: "PLAN_LIMIT" | "PLAN_READ_ONLY",
    message = code === "PLAN_LIMIT"
      ? "Você atingiu o limite do seu plano."
      : "Seu plano permite só consultar este recurso.",
  ) {
    super(message);
    this.name = "PlanLimitError";
    this.code = code;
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

/** Limite de requisições estourado (ex.: chave de API de agente) → HTTP 429. */
export class TooManyRequestsError extends Error {
  status = 429;
  constructor(message = "Muitas requisições. Tente de novo em instantes.") {
    super(message);
    this.name = "TooManyRequestsError";
  }
}
