/** Presets de período (Semana/Mês/Tudo) compartilhados pelas 3 abas novas de
 *  Relatórios — mesma técnica de `presetRange` em JornadaView, extraída aqui
 *  porque agora há 3 chamadores idênticos em vez de 1. */

export function toInput(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function startOfWeek(base: Date): Date {
  const d = new Date(base);
  const dow = (d.getDay() + 6) % 7; // segunda = 0
  d.setDate(d.getDate() - dow);
  return d;
}

export type ReportPeriodPreset = "semana" | "mes" | "custom";

export function reportPresetRange(p: Exclude<ReportPeriodPreset, "custom">): {
  from: string;
  to: string;
} {
  const now = new Date();
  if (p === "semana") {
    const s = startOfWeek(now);
    const e = new Date(s);
    e.setDate(s.getDate() + 6);
    return { from: toInput(s), to: toInput(e) };
  }
  const s = new Date(now.getFullYear(), now.getMonth(), 1);
  const e = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return { from: toInput(s), to: toInput(e) };
}
