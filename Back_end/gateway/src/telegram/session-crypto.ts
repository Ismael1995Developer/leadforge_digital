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

function aad(tenantId: string, sessionId: string): Buffer {
  return Buffer.from(`leadforge:tg-session:${VERSION}:${tenantId}:${sessionId}`);
}

export function encryptSession(
  plain: string,
  key: Buffer,
  tenantId: string,
  sessionId: string,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(tenantId, sessionId));
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

/** Decifra; `null` se a chave, o tenant, o espaço ou o conteúdo não batem. */
export function decryptSession(
  payload: string,
  key: Buffer,
  tenantId: string,
  sessionId: string,
): string | null {
  try {
    const buf = Buffer.from(payload, "base64");
    if (buf.length <= 28) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
    decipher.setAAD(aad(tenantId, sessionId));
    decipher.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([
      decipher.update(buf.subarray(28)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}
