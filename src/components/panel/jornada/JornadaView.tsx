"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import {
  CalendarRange,
  Clock3,
  Sparkles,
  Gauge,
  ListChecks,
  BarChart3,
  Hourglass,
  Users,
  Clock,
} from "lucide-react";
import { fmtDuration } from "@/lib/tarefas/time";
import {
  TASK_STATUS_LABELS,
  type Executor,
  type TaskStatus,
} from "@/lib/tarefas/types";
import { EXECUTOR_META } from "@/components/panel/tarefas/executors";
import { HorarioModal } from "./HorarioModal";
import type { JornadaDTO, JornadaDay } from "@/lib/jornada/types";
import type { UserDTO } from "@/lib/usuarios/types";
import type { SpaceConfig } from "@/lib/spaces/config";

// ----------------------------------------------------------------------------
// Helpers de data (período)
// ----------------------------------------------------------------------------

function toInput(d: Date): string {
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

type Preset = "hoje" | "semana" | "mes" | "custom";

function presetRange(p: Exclude<Preset, "custom">): {
  from: string;
  to: string;
} {
  const now = new Date();
  if (p === "hoje") return { from: toInput(now), to: toInput(now) };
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

// ----------------------------------------------------------------------------
// Componentes locais
// ----------------------------------------------------------------------------

function Kpi({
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
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <div className="mb-1 flex items-center gap-1.5 text-navy-100/50">
        <Icon className="h-3.5 w-3.5" />
        <p className="text-xs">{label}</p>
      </div>
      <p className={`text-xl font-bold ${accent}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-navy-100/40">{hint}</p>}
    </div>
  );
}

/** Barras empilhadas humano × assistido por dia. */
function DayChart({ days }: { days: JornadaDay[] }) {
  const max = Math.max(1, ...days.map((d) => d.totalSeconds));
  const hasData = days.some((d) => d.totalSeconds > 0);
  if (!hasData) {
    return (
      <p className="py-6 text-center text-xs text-navy-100/30">
        Sem tempo registrado neste período.
      </p>
    );
  }
  return (
    <div>
      <div className="flex h-36 items-end gap-[3px]">
        {days.map((d) => {
          const hH = (d.humanSeconds / max) * 100;
          const hA = (d.assistedSeconds / max) * 100;
          return (
            <div
              key={d.date}
              className="flex flex-1 flex-col justify-end"
              title={`Dia ${d.day} · Humano ${fmtDuration(d.humanSeconds)} · Assistido ${fmtDuration(d.assistedSeconds)}`}
            >
              <div
                className="w-full rounded-t bg-violet-400/70"
                style={{ height: `${hA}%` }}
              />
              <div
                className="w-full bg-emerald-400/80"
                style={{ height: `${hH}%` }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex items-center gap-4 text-[11px] text-navy-100/50">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm bg-emerald-400/80" /> Jornada
          humana
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm bg-violet-400/70" /> Assistido
          (IA/sistema)
        </span>
      </div>
    </div>
  );
}

const STATUS_DONE: TaskStatus[] = ["DONE", "SOLAR_DONE"];

interface JornadaViewProps {
  space: SpaceConfig;
  currentUserId: string;
  currentUserName: string;
  isAdmin: boolean;
}

export function JornadaView({
  space,
  currentUserId,
  currentUserName,
  isAdmin,
}: JornadaViewProps) {
  const initial = useMemo(() => presetRange("semana"), []);
  const [preset, setPreset] = useState<Preset>("semana");
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [data, setData] = useState<JornadaDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  // Admin escolhe o colaborador ("" = todos); colaborador é travado em si.
  const [selectedUser, setSelectedUser] = useState("");
  const [team, setTeam] = useState<{ id: string; name: string }[]>([]);
  const [editingSchedule, setEditingSchedule] = useState(false);

  // Carrega a equipe (só admin) para o seletor de colaborador.
  useEffect(() => {
    if (!isAdmin) return;
    fetch("/api/painel/usuarios")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) =>
        setTeam(
          j?.users?.map((u: UserDTO) => ({ id: u.id, name: u.name })) ?? [],
        ),
      )
      .catch(() => {});
  }, [isAdmin]);

  const applyPreset = (p: Exclude<Preset, "custom">) => {
    const r = presetRange(p);
    setPreset(p);
    setFrom(r.from);
    setTo(r.to);
  };

  const load = useCallback(() => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    const uid = isAdmin ? selectedUser : currentUserId;
    fetch(`/api/painel/jornada?from=${from}&to=${to}&userId=${uid}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(j?.jornada ?? null))
      .finally(() => setLoading(false));
  }, [from, to, isAdmin, selectedUser, currentUserId]);

  useEffect(() => {
    load();
  }, [load]);

  // De quem é o horário que o botão "Horários" edita.
  const scheduleTargetId = isAdmin ? selectedUser : currentUserId;
  const scheduleTargetName = isAdmin
    ? (team.find((t) => t.id === selectedUser)?.name ?? "")
    : currentUserName;

  const adherence =
    data && data.estimatedSeconds > 0
      ? (data.totalSeconds / data.estimatedSeconds) * 100
      : null;

  const presets: { id: Exclude<Preset, "custom">; label: string }[] = [
    { id: "hoje", label: "Hoje" },
    { id: "semana", label: "Semana" },
    { id: "mes", label: "Mês" },
  ];

  return (
    <div className="flex min-h-[calc(100dvh-3.25rem)] flex-col p-4 sm:p-6 lg:min-h-screen lg:p-8">
      {/* Cabeçalho + período */}
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3">
          <CalendarRange className={`h-6 w-6 ${space.accent.text}`} />
          <div>
            <h1 className="text-2xl font-bold text-white">
              Jornada de Trabalho
            </h1>
            <p className="text-sm text-navy-100/50">
              Tempo executado por você e em paralelo (IA, sistema,
              monitoramento)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-white/10 p-0.5">
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  preset === p.id
                    ? "bg-white/10 text-white"
                    : "text-navy-100/60 hover:text-white"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <input
            type="date"
            value={from}
            onChange={(e) => {
              setPreset("custom");
              setFrom(e.target.value);
            }}
            className="rounded-lg border border-white/10 bg-navy-950/60 px-2.5 py-1.5 text-xs text-white focus:border-orange-400/60 focus:outline-none"
          />
          <span className="text-navy-100/30">–</span>
          <input
            type="date"
            value={to}
            onChange={(e) => {
              setPreset("custom");
              setTo(e.target.value);
            }}
            className="rounded-lg border border-white/10 bg-navy-950/60 px-2.5 py-1.5 text-xs text-white focus:border-orange-400/60 focus:outline-none"
          />
        </div>
      </div>

      {/* Colaborador + horário de trabalho */}
      <div className="mb-6 flex flex-wrap items-center gap-2">
        {isAdmin && (
          <div className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5">
            <Users className="h-3.5 w-3.5 text-navy-100/40" />
            <select
              value={selectedUser}
              onChange={(e) => setSelectedUser(e.target.value)}
              className="bg-transparent text-xs text-white focus:outline-none"
            >
              <option value="" className="bg-navy-950">
                Todos os colaboradores
              </option>
              {team.map((t) => (
                <option key={t.id} value={t.id} className="bg-navy-950">
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <button
          type="button"
          onClick={() => setEditingSchedule(true)}
          disabled={!scheduleTargetId}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          title={
            scheduleTargetId
              ? "Editar horário de trabalho"
              : "Selecione um colaborador para editar o horário"
          }
        >
          <Clock className="h-3.5 w-3.5" />
          Horário de trabalho
        </button>
        {isAdmin && !selectedUser && (
          <span className="text-[11px] text-navy-100/40">
            Selecione um colaborador para editar a jornada dele.
          </span>
        )}
      </div>

      {loading ? (
        <p className="text-sm text-navy-100/40">Analisando jornada…</p>
      ) : !data ? (
        <p className="text-sm text-navy-100/40">Não foi possível carregar.</p>
      ) : (
        <div className="space-y-6">
          {/* KPIs principais */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi
              label="Jornada humana"
              value={fmtDuration(data.humanSeconds)}
              icon={Clock3}
              accent="text-emerald-300"
              hint={
                data.daysWithWork > 0
                  ? `${fmtDuration(
                      Math.round(data.humanSeconds / data.daysWithWork),
                    )}/dia · ${data.daysWithWork} dia(s)`
                  : "sem dias trabalhados"
              }
            />
            <Kpi
              label="Trabalho assistido"
              value={fmtDuration(data.assistedSeconds)}
              icon={Sparkles}
              accent="text-violet-300"
              hint="IA + sistema + monitoramento"
            />
            <Kpi
              label="Total executado"
              value={fmtDuration(data.totalSeconds)}
              icon={Hourglass}
              hint={`${data.sessionCount} sessão(ões)`}
            />
            <Kpi
              label="Estimado × executado"
              value={adherence == null ? "—" : `${Math.round(adherence)}%`}
              icon={Gauge}
              accent={
                adherence == null
                  ? "text-white"
                  : adherence > 110
                    ? "text-red-300"
                    : "text-emerald-300"
              }
              hint={
                data.estimatedSeconds > 0
                  ? `estimado ${fmtDuration(data.estimatedSeconds)}`
                  : "defina estimativas nas tarefas"
              }
            />
          </div>

          {/* Distribuição por executor */}
          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <h2 className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-white">
              <ListChecks className="h-4 w-4 text-orange-300" />
              Quem executou
            </h2>
            <div className="space-y-3">
              {data.byExecutor.map((row) => {
                const m = EXECUTOR_META[row.executor as Executor];
                const Icon = m.icon;
                const pct =
                  data.totalSeconds > 0
                    ? (row.seconds / data.totalSeconds) * 100
                    : 0;
                return (
                  <div key={row.executor}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span
                        className={`inline-flex items-center gap-1.5 ${m.text}`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {m.label}
                      </span>
                      <span className="text-navy-100/60">
                        {fmtDuration(row.seconds)}
                        <span className="ml-1.5 text-navy-100/30">
                          {Math.round(pct)}%
                        </span>
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: m.hex,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Evolução diária */}
          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <h2 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
              <BarChart3 className="h-4 w-4 text-orange-300" />
              Evolução diária
            </h2>
            <DayChart days={data.byDay} />
          </div>

          {/* Tabela por tarefa */}
          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <h2 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
              <ListChecks className="h-4 w-4 text-orange-300" />
              Por tarefa
              <span className="text-[11px] font-normal text-navy-100/40">
                ({data.taskCount})
              </span>
            </h2>
            {data.byTask.length === 0 ? (
              <p className="py-4 text-center text-xs text-navy-100/30">
                Nenhuma tarefa com tempo registrado.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-right text-sm">
                  <thead className="text-xs uppercase tracking-wide text-navy-100/50">
                    <tr>
                      <th className="py-2 text-left">Tarefa</th>
                      <th className="py-2">Estimado</th>
                      <th className="py-2">Executado</th>
                      <th className="py-2">Desvio</th>
                      <th className="py-2 text-left pl-4">Executores</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {data.byTask.map((t) => {
                      const est = (t.estimatedMinutes ?? 0) * 60;
                      const dev = est > 0 ? t.seconds - est : null;
                      const done = STATUS_DONE.includes(t.status);
                      return (
                        <tr key={t.taskId}>
                          <td className="py-2 text-left">
                            <span className="font-medium text-white">
                              {t.title}
                            </span>
                            <span
                              className={`ml-2 rounded px-1.5 py-0.5 text-[10px] ${
                                done
                                  ? "bg-emerald-500/15 text-emerald-300"
                                  : "bg-white/5 text-navy-100/50"
                              }`}
                            >
                              {TASK_STATUS_LABELS[t.status]}
                            </span>
                          </td>
                          <td className="py-2 text-navy-100/60">
                            {est > 0 ? fmtDuration(est) : "—"}
                          </td>
                          <td className="py-2 font-medium text-white">
                            {fmtDuration(t.seconds)}
                          </td>
                          <td
                            className={`py-2 ${
                              dev == null
                                ? "text-navy-100/30"
                                : dev > 0
                                  ? "text-red-300"
                                  : "text-emerald-300"
                            }`}
                          >
                            {dev == null
                              ? "—"
                              : `${dev > 0 ? "+" : "−"}${fmtDuration(Math.abs(dev))}`}
                          </td>
                          <td className="py-2 pl-4 text-left">
                            <div className="flex flex-wrap gap-1">
                              {(
                                Object.entries(t.byExecutor) as [
                                  Executor,
                                  number,
                                ][]
                              )
                                .filter(([, s]) => s > 0)
                                .map(([ex, s]) => {
                                  const m = EXECUTOR_META[ex];
                                  const Icon = m.icon;
                                  return (
                                    <span
                                      key={ex}
                                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${m.chip}`}
                                      title={`${m.label}: ${fmtDuration(s)}`}
                                    >
                                      <Icon className="h-2.5 w-2.5" />
                                      {fmtDuration(s)}
                                    </span>
                                  );
                                })}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {editingSchedule && scheduleTargetId && (
        <HorarioModal
          userId={scheduleTargetId}
          userName={scheduleTargetName}
          onClose={() => setEditingSchedule(false)}
          onSaved={() => setEditingSchedule(false)}
        />
      )}
    </div>
  );
}
