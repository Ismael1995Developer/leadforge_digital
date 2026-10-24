import { BadRequestError } from "@backend/lib/api";

/**
 * Normaliza texto livre pra slug de departamento/fila (usado tanto pelo
 * `department` gravado em `WaInboxConversation` quanto pelo `slug` de
 * `WaDepartment` — o mesmo campo, ver `departments/repository.ts`).
 */
export function normalizeDepartment(value: unknown): string {
  const raw = typeof value === "string" ? value : "";
  const normalized = raw.trim().toLowerCase().replace(/\s+/g, "_").slice(0, 40);
  if (!normalized) throw new BadRequestError("Departamento obrigatorio.");
  return normalized;
}
