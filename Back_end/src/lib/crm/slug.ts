import { BadRequestError } from "@backend/lib/api";

/**
 * Normaliza texto livre pra slug (pipeline/etapa/item de catálogo) — mesmo
 * formato de Back_end/src/lib/whatsapp/departments/slug.ts, reaproveitado aqui pra
 * não divergir de convenção entre módulos que têm o mesmo formato de tela
 * (catálogo configurável em Configurações).
 */
export function slugify(value: unknown, maxLen = 60): string {
  const raw = typeof value === "string" ? value : "";
  const normalized = raw
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // remove acentos (marcas diacríticas combinantes pós-NFD)
    .replace(/[^a-z0-9\s_-]/g, "")
    .replace(/\s+/g, "_")
    .slice(0, maxLen);
  if (!normalized) {
    throw new BadRequestError("Nome inválido para gerar identificador.");
  }
  return normalized;
}
