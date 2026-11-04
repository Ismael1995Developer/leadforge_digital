import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Cifra da sessão MTProto em repouso (AES-256-GCM). A sessão é acesso total à
 * conta do Telegram, então o arquivo no volume nunca guarda o texto puro.
 *
 * Mesmo formato do cofre de acessos (`Back_end/src/lib/acessos/crypto.ts`:
 * base64 de iv[12] || tag[16] || dados), que o gateway não importa por ser um
 * pacote à parte. Diferenças deliberadas: chave dedicada de 32 bytes (sem
 * derivar de outro segredo) e dado associado (AAD) com tenant e espaço — a
 * sessão cifrada para um tenant/espaço não abre em outro, nem se alguém
 * editar os metadados do arquivo.
 */

const VERSION = "v1";

function aad(kind: "tg-session" | "tg-outbox", tenantId: string, sessionId: string): Buffer {
  return Buffer.from(`leadforge:${kind}:${VERSION}:${tenantId}:${sessionId}`);
}

function seal(plain: string, key: Buffer, associated: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(associated);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

function open(payload: string, key: Buffer, associated: Buffer): string | null {
  try {
    const buf = Buffer.from(payload, "base64");
    if (buf.length <= 28) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
    decipher.setAAD(associated);
    decipher.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([
      decipher.update(buf.subarray(28)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

export function encryptSession(
  plain: string,
  key: Buffer,
  tenantId: string,
  sessionId: string,
): string {
  return seal(plain, key, aad("tg-session", tenantId, sessionId));
}

/** Decifra; `null` se a chave, o tenant, o espaço ou o conteúdo não batem. */
export function decryptSession(
  payload: string,
  key: Buffer,
  tenantId: string,
  sessionId: string,
): string | null {
  return open(payload, key, aad("tg-session", tenantId, sessionId));
}

/** Fila local de entrega. O AAD não abre a sessão, nem o contrário. */
export function encryptOutbox(
  plain: string,
  key: Buffer,
  tenantId: string,
  sessionId: string,
): string {
  return seal(plain, key, aad("tg-outbox", tenantId, sessionId));
}

export function decryptOutbox(
  payload: string,
  key: Buffer,
  tenantId: string,
  sessionId: string,
): string | null {
  return open(payload, key, aad("tg-outbox", tenantId, sessionId));
}
