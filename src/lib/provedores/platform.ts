/**
 * Chave do registry ↔ `IntegrationPlatform` — módulo-folha (sem banco, sem
 * sessão), para quem só precisa validar a plataforma de um provider.
 */

import { IntegrationPlatform } from "@prisma/client";

const PLATFORMS = new Set<string>(Object.values(IntegrationPlatform));

export function asIntegrationPlatform(key: string): IntegrationPlatform | null {
  return PLATFORMS.has(key) ? (key as IntegrationPlatform) : null;
}
