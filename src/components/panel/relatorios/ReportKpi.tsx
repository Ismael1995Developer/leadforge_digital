/** Card de KPI compartilhado pelas abas de Relatórios (Tarefas/Planejamentos/
 *  Reuniões) — mesmo visual do `Kpi` de Jornada, extraído aqui porque as 3
 *  abas novas precisam do mesmo card, não uma cópia por aba. */
export function ReportKpi({
  label,
  value,
  icon: Icon,
  accent = "text-white",
  hint,
}: {
  label: string;
  value: string;
  icon: React.ElementType;
  accent?: string;
  hint?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <div className="mb-1 flex items-center gap-1.5 text-navy-100/50">
        <Icon className="h-3.5 w-3.5" />
        <p className="text-xs">{label}</p>
      </div>
      <p className={`text-xl font-bold ${accent}`}>{value}</p>
      {hint && (
        <div className="mt-0.5 text-[11px] text-navy-100/40">{hint}</div>
      )}
    </div>
  );
}
