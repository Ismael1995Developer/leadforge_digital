/**
 * Identidade do DISPOSITIVO para a presença.
 *
 * Gerada no servidor e guardada em cookie httpOnly. Duas razões:
 *
 * 1. O navegador não escolhe o próprio identificador — um cliente adulterado
 *    não consegue se passar por outro dispositivo nem inflar o número de
 *    sessões.
 * 2. Abas do mesmo navegador compartilham o cookie, que é exatamente o que
 *    faz dez abas contarem como uma sessão só.
 *
 * É um valor aleatório e opaco: não identifica hardware, não sobrevive à
 * limpeza de cookies e não serve para fingerprint.
 */

import { randomUUID } from "crypto";
import {
  readRequestCookie,
  writeRequestCookie,
} from "@backend/lib/auth/request-context";

export const DEVICE_COOKIE = "lf_device";
const MAX_AGE_SECONDS = 60 * 60 * 24 * 180; // 180 dias

/** Formato aceito — recusa qualquer coisa que não tenhamos emitido. */
const DEVICE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Id do dispositivo desta requisição, criando um se ainda não houver.
 *
 * Só pode ser chamada de um route handler (onde escrever cookie é permitido).
 */
export async function ensureDeviceId(): Promise<string> {
  const atual = await readRequestCookie(DEVICE_COOKIE);
  if (atual && DEVICE_ID.test(atual)) return atual;

  const novo = randomUUID();
  await writeRequestCookie(DEVICE_COOKIE, novo, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: MAX_AGE_SECONDS,
  });
  return novo;
}

/** Id já existente, sem criar — para leitura (marcar "esta sessão"). */
export async function readDeviceId(): Promise<string | null> {
  const atual = await readRequestCookie(DEVICE_COOKIE);
  return atual && DEVICE_ID.test(atual) ? atual : null;
}
