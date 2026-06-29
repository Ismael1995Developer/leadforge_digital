/**
 * Criptografia das senhas do Cofre de Acessos (AES-256-GCM).
 *
 * A chave NÃO fica no banco: é derivada (SHA-256) de uma variável de ambiente
 * — ACCESS_VAULT_KEY (dedicada) ou, na falta, AUTH_SECRET (já existe no app).
 * Formato armazenado: base64( iv[12] || authTag[16] || ciphertext ).
 *
 * Server-only (usa node:crypto). NUNCA importar em componentes de cliente.
 */

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "crypto";

function getKey(): Buffer {
  const secret = process.env.ACCESS_VAULT_KEY || process.env.AUTH_SECRET;
  if (!secret) {
    throw new Error(
      "Chave de criptografia ausente: defina ACCESS_VAULT_KEY ou AUTH_SECRET.",
    );
  }
  return createHash("sha256").update(secret).digest(); // 32 bytes
}

/** Cifra um texto. Retorna base64 (iv+tag+dados) pronto para o banco. */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

/** Decifra; retorna null se a chave mudou ou o dado estiver corrompido. */
export function decryptSecret(payload: string): string | null {
  try {
    const buf = Buffer.from(payload, "base64");
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const data = buf.subarray(28);
    const decipher = createDecipheriv("aes-256-gcm", getKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString(
      "utf8",
    );
  } catch {
    return null;
  }
}
