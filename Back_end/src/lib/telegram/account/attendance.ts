/**
 * Regra pura de quem atende no espaço. Igual à do WhatsApp: admin vê todos;
 * colaborador só `spaces` ∩ `whatsappSpaces`. Sem autenticação aqui — quem
 * exige a sessão é `assertTelegramAttendance`.
 */

import { isSpaceId, SPACE_IDS, type SpaceId } from "@backend/lib/spaces/config";

export function telegramAttendanceSpaces(user: {
  role?: string | null;
  spaces?: string[] | null;
  whatsappSpaces?: string[] | null;
}): SpaceId[] {
  if (user.role === "admin" || !user.role) return [...SPACE_IDS];
  const spaces = (user.spaces ?? []).filter(isSpaceId);
  const allowed = (user.whatsappSpaces ?? []).filter(isSpaceId);
  return spaces.filter((space) => allowed.includes(space));
}
