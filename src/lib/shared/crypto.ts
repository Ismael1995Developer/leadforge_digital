/**
 * Hash genérico, sem domínio — usado por qualquer módulo que precise de um
 * fingerprint estável e não reversível de um valor (ex.: PII normalizada
 * antes de entrar numa chave de log/lock, ou hash exigido por uma API
 * externa). Puro, sem I/O.
 */
import { createHash } from "node:crypto";

/** SHA-256 hex minúsculo do UTF-8 do valor. */
export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
