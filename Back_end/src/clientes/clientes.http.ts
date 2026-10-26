/**
 * Helpers HTTP compartilhados pelos controllers do domínio clientes.
 *
 * Só adaptação de borda (autenticação do principal, query string, upload):
 * nenhuma regra de negócio mora aqui — ela fica em `lib/clientes` e afins.
 */

import type { Response } from "express";
import { ForbiddenError, UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";

/** Arquivo recebido pelo `FileInterceptor` (multer em memória). */
export type ArquivoUpload = {
  buffer: Buffer;
  originalname?: string;
  mimetype?: string;
};

export type Query_ = Record<string, unknown>;

/** Principal autenticado (o guard global já exigiu `requireAuth`). */
export async function usuarioAutenticado() {
  const user = await getRequestPrincipal();
  if (!user?.id) throw new UnauthorizedError();
  return user;
}

/** Admin de painel — chave de API nunca passa (paridade com `requireAdmin`). */
export async function adminDaSessao() {
  const user = await usuarioAutenticado();
  if (user.via === "api-key" || user.role !== "admin") {
    throw new ForbiddenError();
  }
  return user;
}

/** Valor de query string só quando for um texto (ignora `?a=1&a=2`). */
export function texto(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

/** `File` web a partir do upload do multer (as libs recebem `File`). */
export function paraWebFile(file: ArquivoUpload): File {
  return new File(
    [new Uint8Array(file.buffer)],
    file.originalname || "arquivo",
    { type: file.mimetype || "application/octet-stream" },
  );
}

/**
 * 400 com mensagem própria + `issues` — o formato que as rotas Next devolvem
 * quando validam com `safeParse` e a UI mostra `error` (o filtro global só
 * emite `{ error }`, por isso estas rotas respondem direto via passthrough).
 */
export function respostaInvalida(
  res: Response,
  error: string,
  issues: unknown,
): { error: string; issues: unknown } {
  res.status(400);
  return { error, issues };
}
