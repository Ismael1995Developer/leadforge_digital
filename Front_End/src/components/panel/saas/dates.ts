/**
 * Datas de formulário da Gestão SaaS (anúncios e cupons): ISO ↔ valor de
 * `datetime-local` (hora local, sem segundos).
 */

export function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const toIso = (local: string): string | null =>
  local ? new Date(local).toISOString() : null;
