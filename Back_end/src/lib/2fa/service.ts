/**
 * Verificação em duas etapas (2FA) por TOTP — LeadForge OS (Fase 2/segurança).
 *
 * Server-only. O segredo TOTP é guardado CRIPTOGRAFADO (reusa o AES do cofre);
 * os códigos de backup são guardados com hash bcrypt (uso único).
 */

import { randomInt } from "crypto";
import { authenticator } from "otplib";
import bcrypt from "bcryptjs";
import { encryptSecret, decryptSecret } from "@backend/lib/acessos/crypto";

const ISSUER = "LeadForge OS";

// Tolera ±1 janela (30s) de diferença de relógio.
authenticator.options = { window: 1 };

export function generateSecret(): string {
  return authenticator.generateSecret();
}

export function buildOtpauthUrl(email: string, secret: string): string {
  return authenticator.keyuri(email, ISSUER, secret);
}

export function verifyTotp(secret: string, token: string): boolean {
  try {
    return authenticator.verify({ token: token.replace(/\s+/g, ""), secret });
  } catch {
    return false;
  }
}

export function encryptTotpSecret(secret: string): string {
  return encryptSecret(secret);
}

export function decryptTotpSecret(enc: string): string | null {
  return decryptSecret(enc);
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sem ambíguos (0/O, 1/I)

/** Gera N códigos de backup em texto puro (exibidos só uma vez). */
export function generateBackupCodes(n = 8): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    let code = "";
    for (let j = 0; j < 8; j++)
      code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    out.push(`${code.slice(0, 4)}-${code.slice(4)}`);
  }
  return out;
}

/** Normaliza um código de backup para comparação (sem hífen/espaço, maiúsculo). */
export function normalizeBackupCode(code: string): string {
  return code.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

export async function hashBackupCodes(codes: string[]): Promise<string[]> {
  return Promise.all(codes.map((c) => bcrypt.hash(normalizeBackupCode(c), 10)));
}

/**
 * Confere TOTP ou um código de backup. Não grava. O backup aceito sai da
 * lista devolvida; o TOTP devolve a lista intacta. Código errado não revela
 * qual dos dois falhou.
 */
export async function acceptSecondFactor(
  user: { twoFactorSecret: string | null; twoFactorBackupCodes: string[] },
  code: string,
): Promise<{ ok: true; backupCodes: string[] } | { ok: false }> {
  const raw = code.trim();
  if (!raw) return { ok: false };
  if (user.twoFactorSecret) {
    const secret = decryptTotpSecret(user.twoFactorSecret);
    if (secret && verifyTotp(secret, raw)) {
      return { ok: true, backupCodes: user.twoFactorBackupCodes };
    }
  }
  const idx = await matchBackupCode(user.twoFactorBackupCodes, raw);
  if (idx < 0) return { ok: false };
  return {
    ok: true,
    backupCodes: user.twoFactorBackupCodes.filter((_, i) => i !== idx),
  };
}

/** Índice do código de backup que casa (para consumir), ou -1. */
export async function matchBackupCode(
  hashed: string[],
  code: string,
): Promise<number> {
  const norm = normalizeBackupCode(code);
  if (!norm) return -1;
  for (let i = 0; i < hashed.length; i++) {
    if (await bcrypt.compare(norm, hashed[i])) return i;
  }
  return -1;
}
