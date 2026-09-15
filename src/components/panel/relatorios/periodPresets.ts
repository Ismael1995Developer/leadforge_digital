/** Presets de período (Hoje/Semana/Mês/Ano) dos filtros globais de
 *  Relatórios — mesma técnica de `presetRange` em JornadaView. Calendário
 *  local do navegador: o servidor converte as datas para o fuso da operação. */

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

export type ReportPeriodPreset = "hoje" | "semana" | "mes" | "ano" | "custom";

export const REPORT_PRESET_LABELS: Record<
  Exclude<ReportPeriodPreset, "custom">,
  string
> = {
  hoje: "Hoje",
  semana: "Semana",
  mes: "Mês",
  ano: "Ano",
};

export function reportPresetRange(
  p: Exclude<ReportPeriodPreset, "custom">,
  now: Date = new Date(),
): {
  from: string;
  to: string;
} {
  if (p === "hoje") {
    return { from: toInput(now), to: toInput(now) };
  }
  if (p === "semana") {
    const s = startOfWeek(now);
    const e = new Date(s);
    e.setDate(s.getDate() + 6);
    return { from: toInput(s), to: toInput(e) };
  }
  if (p === "ano") {
    return {
      from: toInput(new Date(now.getFullYear(), 0, 1)),
      to: toInput(new Date(now.getFullYear(), 11, 31)),
    };
  }
  const s = new Date(now.getFullYear(), now.getMonth(), 1);
  const e = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return { from: toInput(s), to: toInput(e) };
}
