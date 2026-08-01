/**
 * Assinatura de acesso temporário à mídia de um post, pra n8n/Meta buscarem a
 * imagem/vídeo sem sessão de navegador (a rota autenticada do calendário não
 * é alcançável pelo n8n). HMAC + expiração curta — nunca uma URL pública
 * permanente. Função pura: recebe segredo/base URL por parâmetro (não lê
 * `process.env` diretamente), pro mesmo motivo de webhook-url.ts (testável
 * isolada, sem I/O escondido).
 */

import { signDispatchRequest, timingSafeEqualHex } from "./hmac";

export interface SignedMediaAccess {
  url: string;
  token: string;
  exp: number;
}

function buildManifest(jobId: string, mediaId: string, exp: number): string {
  return `${jobId}.${mediaId}.${exp}`;
}

export function signMediaAccess(input: {
  jobId: string;
  mediaId: string;
  secret: string;
  baseUrl: string;
  nowSec?: number;
  expiresInSec?: number;
}): SignedMediaAccess {
  const now = input.nowSec ?? Math.floor(Date.now() / 1000);
  const exp = now + (input.expiresInSec ?? 1800);
  const token = signDispatchRequest(
    buildManifest(input.jobId, input.mediaId, exp),
    String(exp),
    input.secret,
  );
  const base = input.baseUrl.replace(/\/+$/, "");
  const path = `/api/public/social-publications/media/${input.jobId}/${input.mediaId}`;
  const url = `${base}${path}?token=${token}&exp=${exp}`;
  return { url, token, exp };
}

export function verifyMediaAccess(input: {
  jobId: string;
  mediaId: string;
  token: string;
  exp: number;
  secret: string;
  nowSec?: number;
}): boolean {
  const now = input.nowSec ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(input.exp) || input.exp < now) return false;

  const expected = signDispatchRequest(
    buildManifest(input.jobId, input.mediaId, input.exp),
    String(input.exp),
    input.secret,
  );
  return timingSafeEqualHex(expected, input.token);
}
