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

/* ---------- Feature-064: horário de Brasília, qualquer que seja o navegador ---------- */

export const SAO_PAULO = "America/Sao_Paulo";

const spParts = new Intl.DateTimeFormat("en-US", {
  timeZone: SAO_PAULO,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

function wallClock(at: Date) {
  const parts = spParts.formatToParts(at);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
  };
}

/** Diferença (min) entre o relógio de São Paulo e o UTC naquele instante. */
function offsetMinutes(at: Date): number {
  const w = wallClock(at);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  return Math.round(
    (asUtc - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000,
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

/** ISO → valor de `datetime-local` no horário de Brasília. */
export function toSaoPauloInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const w = wallClock(d);
  return `${w.year}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}`;
}

/**
 * Valor de `datetime-local` lido como horário de Brasília → ISO (UTC). O fuso
 * vem do Intl (sem offset fixo), então segue valendo se o horário de verão
 * voltar. Formato inválido devolve null.
 */
export function fromSaoPauloInput(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const naive = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!);
  const first = naive - offsetMinutes(new Date(naive)) * 60_000;
  // Segunda passada acerta a virada de horário (offset do instante final).
  const instant = naive - offsetMinutes(new Date(first)) * 60_000;
  return new Date(instant).toISOString();
}

/** "01/12/2026 22:00" no horário de Brasília. */
export function formatSaoPaulo(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const w = wallClock(d);
  return `${pad(w.day)}/${pad(w.month)}/${w.year} ${pad(w.hour)}:${pad(w.minute)}`;
}
