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
  Pencil,
  Plus,
  Download,
  Mail,
  Send,
  History,
  AlarmClockOff,
  Target,
} from "lucide-react";
import {
  fmtDuration,
  computeAdherencePercent,
} from "@backend/lib/tarefas/time";
import {
  TASK_STATUS_LABELS,
  EXECUTOR_LABELS,
  TIME_ENTRY_ORIGIN_LABELS,
  type Executor,
  type TaskStatus,
} from "@backend/lib/tarefas/types";
import { EXECUTOR_META } from "@frontend/components/panel/tarefas/executors";
import { LancarHorasModal } from "@frontend/components/panel/tarefas/LancarHorasModal";
import { HorarioModal } from "./HorarioModal";
import { EditarSessaoModal } from "./EditarSessaoModal";
import {
  renderJornadaReportHtml,
  inferReportKind,
} from "@backend/lib/jornada/report";
import type {
  JornadaDTO,
  JornadaDay,
  JornadaSession,
  WeeklyTargetStatus,
} from "@backend/lib/jornada/types";
import type { UserDTO } from "@backend/lib/usuarios/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";

/** Fase 9.2 — meta semanal: rótulo/cor por status (mesmo vocabulário do relatório). */
const WEEKLY_STATUS_META: Record<
  WeeklyTargetStatus,
  { label: string; text: string; hex: string }
> = {
  NO_TARGET: { label: "Sem meta", text: "text-navy-100/50", hex: "#64748b" },
  BELOW: { label: "Abaixo do ritmo", text: "text-amber-300", hex: "#fbbf24" },
  ON_TRACK: { label: "No ritmo", text: "text-orange-300", hex: "#fb923c" },
  COMPLETED: {
    label: "Meta concluída",
    text: "text-emerald-300",
    hex: "#34d399",
  },
  EXCEEDED: { label: "Meta excedida", text: "text-sky-300", hex: "#38bdf8" },
};

/** "44h" quando exato, "44h 20min" quando não — minutos → texto (fmtDuration
 *  trabalha em segundos). */
function fmtMinutes(minutes: number): string {
  return fmtDuration(minutes * 60);
}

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

/** "2026-08-24" → "24/08/2026" — mesma formatação (e mesma limitação: só
 *  reformata a string, sem tocar fuso) do `fmtDate` privado de
 *  `lib/jornada/report.ts`; `from`/`to` aqui já são "YYYY-MM-DD" puro. */
function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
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
  subtitle,
}: {
  label: string;
  value: string;
  icon: React.ElementType;
  accent?: string;
  hint?: React.ReactNode;
  /** Identifica DE QUEM é este KPI (nome real ou "Equipe <espaço>") — usado
   *  no card "Jornada humana" para deixar claro o dono do relatório, nunca
   *  hardcoded. */
  subtitle?: string;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <div className="mb-1 flex items-center gap-1.5 text-navy-100/50">
        <Icon className="h-3.5 w-3.5" />
        <p className="truncate text-xs" title={label}>
          {label}
        </p>
      </div>
      {subtitle && (
        <p
          className="mb-0.5 truncate text-[11px] font-medium text-white/80"
          title={subtitle}
        >
          {subtitle}
        </p>
      )}
      <p className={`text-xl font-bold ${accent}`}>{value}</p>
      {hint && (
        <div className="mt-0.5 text-[11px] text-navy-100/40">{hint}</div>
      )}
    </div>
  );
}

/** Barras empilhadas humano × assistido por dia. */
function DayChart({
  days,
  emptyMessage,
}: {
  days: JornadaDay[];
  /** Mensagem quando não há apontamento no período — já traz o nome da
   *  pessoa/equipe filtrada (ver `journeyEmptyMessage` no componente pai),
   *  nunca um texto genérico que esconda QUEM foi consultado. */
  emptyMessage: string;
}) {
  const max = Math.max(1, ...days.map((d) => d.totalSeconds));
  const hasData = days.some((d) => d.totalSeconds > 0);
  if (!hasData) {
    return (
      <p className="py-6 text-center text-xs text-navy-100/30">
        {emptyMessage}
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
              className="flex h-full flex-1 flex-col justify-end"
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

/** Formata um intervalo ISO → "dd/mm HH:MM–HH:MM" (hora local). */
function fmtSessionRange(startIso: string, endIso: string): string {
  const s = new Date(startIso);
  const e = new Date(endIso);
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${pad(s.getDate())}/${pad(s.getMonth() + 1)}`;
  const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${day} ${hm(s)}–${hm(e)}`;
}

interface JornadaViewProps {
  space: SpaceConfig;
  currentUserId: string;
  currentUserName: string;
  currentUserEmail: string;
  isAdmin: boolean;
  /** Dentro de Relatórios (Fase C3): período e colaborador vêm dos filtros
   *  globais, e imprimir/PDF/e-mail ficam na barra da página. Ausente = a
   *  tela /dashboard/jornada de sempre, com os próprios controles. */
  controlled?: { from: string; to: string; userId: string };
  /** Avisa o pai a cada carga (indicadores da aba Jornada). */
  onData?: (data: JornadaDTO | null) => void;
}

export function JornadaView({
  space,
  currentUserId,
  currentUserName,
  currentUserEmail,
  isAdmin,
  controlled,
  onData,
}: JornadaViewProps) {
  const initial = useMemo(() => presetRange("semana"), []);
  const [preset, setPreset] = useState<Preset>("semana");
  const [ownFrom, setFrom] = useState(initial.from);
  const [ownTo, setTo] = useState(initial.to);
  const from = controlled?.from ?? ownFrom;
  const to = controlled?.to ?? ownTo;
  const [data, setData] = useState<JornadaDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  // Admin escolhe o colaborador ("" = todos); colaborador é travado em si.
  const [ownSelectedUser, setSelectedUser] = useState("");
  const selectedUser = controlled ? controlled.userId : ownSelectedUser;
  const [team, setTeam] = useState<{ id: string; name: string }[]>([]);
  const [editingSchedule, setEditingSchedule] = useState(false);
  const [editingSession, setEditingSession] = useState<JornadaSession | null>(
    null,
  );
  const [showLancarHoras, setShowLancarHoras] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailTo, setEmailTo] = useState(currentUserEmail);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailMsg, setEmailMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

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

  useEffect(() => {
    onData?.(data);
  }, [data, onData]);

  // De quem é o horário que o botão "Horários" edita.
  const scheduleTargetId = isAdmin ? selectedUser : currentUserId;
  const scheduleTargetName = isAdmin
    ? (team.find((t) => t.id === selectedUser)?.name ?? "")
    : currentUserName;

  const adherence = data
    ? computeAdherencePercent(data.estimatedSeconds, data.totalSeconds)
    : null;

  // Nome de quem é o relatório (consolidado quando admin não filtra ninguém).
  // Consolidado mostra "Equipe <espaço>" (ex.: "Equipe MyFamily") em vez de um
  // "Equipe" genérico — identifica de qual time é o relatório sem hardcode
  // (reaproveita o nome do espaço ativo, o mesmo já usado no cabeçalho do
  // relatório em HTML).
  const reportPersonName = isAdmin
    ? selectedUser
      ? (team.find((t) => t.id === selectedUser)?.name ?? "Colaborador")
      : `Equipe ${space.name}`
    : currentUserName;

  const reportMeta = {
    personName: reportPersonName,
    kindLabel: inferReportKind(from, to),
    spaceName: space.name,
  };

  // UX: deixa explícito na tela QUEM/QUAL período está sendo visualizado —
  // mesmo estado de sempre (isAdmin/selectedUser/reportPersonName/from/to),
  // nenhum estado novo. "da Equipe X" vs "para Fulano" porque
  // `reportPersonName` já vem como "Equipe <espaço>" no consolidado.
  const isConsolidated = isAdmin && !selectedUser;
  const journeyPeriodLabel = `${reportPersonName} · ${fmtDate(from)} a ${fmtDate(to)}`;
  const journeyEmptyMessage = `Nenhum apontamento de jornada ${
    isConsolidated ? "da" : "para"
  } ${reportPersonName} neste período.`;

  const downloadReport = () => {
    if (!data) return;
    const html = renderJornadaReportHtml(data, reportMeta);
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `jornada-${reportPersonName
      .toLowerCase()
      .replace(/\s+/g, "-")}-${from}_a_${to}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sendReport = async () => {
    setEmailMsg(null);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailTo)) {
      setEmailMsg({ ok: false, text: "Informe um e-mail válido." });
      return;
    }
    setSendingEmail(true);
    try {
      const res = await fetch("/api/painel/jornada/relatorio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          from,
          to,
          userId: isAdmin ? selectedUser : undefined,
          to_email: emailTo,
          personName: reportPersonName,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Erro ao enviar.");
      setEmailMsg({ ok: true, text: `Relatório enviado para ${emailTo}.` });
      setEmailOpen(false);
    } catch (e) {
      setEmailMsg({
        ok: false,
        text: e instanceof Error ? e.message : "Erro ao enviar.",
      });
    } finally {
      setSendingEmail(false);
    }
  };

  const presets: { id: Exclude<Preset, "custom">; label: string }[] = [
    { id: "hoje", label: "Hoje" },
    { id: "semana", label: "Semana" },
    { id: "mes", label: "Mês" },
  ];

  return (
    // Sem calc de viewport: a página só flui normalmente e quem rola é o
    // `<main>` do PanelShell — não há região interna com altura travada
    // aqui (diferente de um Kanban), então `min-h-screen` era só cosmético.
    <div className="p-1">
      {/* Cabeçalho + período */}
      {!controlled && (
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
      )}

      {/* Colaborador + horário de trabalho */}
      <div className="print-hide mb-6 flex flex-wrap items-center gap-2">
        {isAdmin && !controlled && (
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
        <button
          type="button"
          onClick={() => setShowLancarHoras(true)}
          className={`inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r ${space.accent.badge} px-3 py-1.5 text-xs font-semibold text-white transition-transform hover:scale-[1.03]`}
          title="Lançar horas trabalhadas manualmente"
        >
          <Plus className="h-3.5 w-3.5" />
          Lançar horas
        </button>

        {/* Relatório do período (semanal/mensal): baixar ou enviar por e-mail */}
        {!controlled && (
          <>
            <button
              type="button"
              onClick={downloadReport}
              disabled={!data}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              title={`Baixar relatório de ${journeyPeriodLabel}`}
            >
              <Download className="h-3.5 w-3.5" />
              Baixar relatório
            </button>
            <button
              type="button"
              onClick={() => {
                setEmailMsg(null);
                setEmailOpen((v) => !v);
              }}
              disabled={!data}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              title={`Enviar por e-mail o relatório de ${journeyPeriodLabel}`}
            >
              <Mail className="h-3.5 w-3.5" />
              Enviar por e-mail
            </button>
          </>
        )}

        {isAdmin && !selectedUser && (
          <span className="text-[11px] text-navy-100/40">
            Selecione um colaborador para editar a jornada dele.
          </span>
        )}
      </div>

      {/* Painel de envio por e-mail (relatório do período exibido) */}
      {emailOpen && !controlled && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/5 p-3">
          <span className="text-xs text-navy-100/60">
            Relatório {reportMeta.kindLabel.toLowerCase()} de{" "}
            <span className="font-medium text-white">{journeyPeriodLabel}</span>{" "}
            →
          </span>
          <input
            type="email"
            value={emailTo}
            onChange={(e) => setEmailTo(e.target.value)}
            placeholder="destino@exemplo.com"
            className="min-w-[220px] flex-1 rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-xs text-white focus:border-orange-400/60 focus:outline-none"
          />
          <button
            type="button"
            onClick={sendReport}
            disabled={sendingEmail}
            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-1.5 text-xs font-semibold text-white transition-transform hover:scale-[1.03] disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {sendingEmail ? "Enviando…" : "Enviar"}
          </button>
        </div>
      )}
      {emailMsg && (
        <p
          className={`mb-4 rounded-lg px-3 py-2 text-xs ${
            emailMsg.ok
              ? "bg-emerald-500/10 text-emerald-300"
              : "bg-red-500/10 text-red-400"
          }`}
        >
          {emailMsg.text}
        </p>
      )}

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
              subtitle={reportPersonName}
              value={fmtDuration(data.humanSeconds)}
              icon={Clock3}
              accent="text-emerald-300"
              hint={
                <div className="flex flex-col gap-0.5">
                  <span>
                    Normal {fmtDuration(data.humanRegularSeconds)} · Extra{" "}
                    {fmtDuration(data.humanOvertimeSeconds)}
                    {data.humanUnclassifiedSeconds > 0 && (
                      <>
                        {" "}
                        · Não classificado{" "}
                        {fmtDuration(data.humanUnclassifiedSeconds)}
                      </>
                    )}
                  </span>
                  <span>
                    {data.daysWithWork > 0
                      ? `${fmtDuration(
                          Math.round(data.humanSeconds / data.daysWithWork),
                        )}/dia · ${data.daysWithWork} dia(s)`
                      : "sem dias trabalhados"}
                  </span>
                </div>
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
              value={adherence == null ? "—" : `${adherence}%`}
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

          {/* Meta semanal (Fase 9.2) — só quando a pessoa filtrada (própria
              jornada ou colaborador selecionado pelo admin) tem meta
              configurada; em "Todos os colaboradores" o resumo vem por
              pessoa dentro de "Quem executou" logo abaixo. É sempre a semana
              ATUAL: só aparece quando o período escolhido inclui hoje. */}
          {data.weeklyTargetInPeriod && data.targetStatus !== "NO_TARGET" && (
            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
              <h2 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
                <Target className="h-4 w-4 text-orange-300" />
                Meta semanal
                <span
                  className={`text-[11px] font-normal ${WEEKLY_STATUS_META[data.targetStatus].text}`}
                >
                  {WEEKLY_STATUS_META[data.targetStatus].label}
                </span>
              </h2>
              <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs text-navy-100/60">
                <span>
                  Meta semanal:{" "}
                  <span className="font-semibold text-white">
                    {fmtMinutes(data.weeklyTargetMinutes ?? 0)}
                  </span>
                </span>
                <span>
                  Executado:{" "}
                  <span className="font-semibold text-white">
                    {fmtMinutes(data.workedWeekMinutes)}
                  </span>
                </span>
                <span>
                  Restante:{" "}
                  <span className="font-semibold text-white">
                    {fmtMinutes(data.remainingMinutes ?? 0)}
                  </span>
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${Math.min(100, data.completionPercent ?? 0)}%`,
                    backgroundColor: WEEKLY_STATUS_META[data.targetStatus].hex,
                  }}
                />
              </div>
              <p className="mt-1.5 text-right text-[11px] text-navy-100/50">
                {data.completionPercent}% concluído
              </p>
            </div>
          )}

          {/* Distribuição por executor — pessoas reais (Fase 9.1: nunca mais
              "Eu (humano)" genérico; "Todos os colaboradores" separa cada
              uma) + IA/Sistema/Monitoramento como categorias próprias. */}
          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <h2 className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-white">
              <ListChecks className="h-4 w-4 text-orange-300" />
              Quem executou
            </h2>
            <div className="space-y-3">
              {data.byUser.map((p) => {
                const m = EXECUTOR_META.HUMAN;
                const Icon = m.icon;
                const pct =
                  data.totalSeconds > 0
                    ? (p.totalSeconds / data.totalSeconds) * 100
                    : 0;
                const title = `Normal ${fmtDuration(p.regularSeconds)} · Extra ${fmtDuration(
                  p.overtimeSeconds,
                )}${
                  p.unclassifiedSeconds > 0
                    ? ` · Não classificado ${fmtDuration(p.unclassifiedSeconds)}`
                    : ""
                }`;
                return (
                  <div key={p.userId} title={title}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span
                        className={`inline-flex items-center gap-1.5 ${m.text}`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {p.name}
                      </span>
                      <span className="text-navy-100/60">
                        {fmtDuration(p.totalSeconds)}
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
                    {/* Resumo de meta semanal por pessoa (Fase 9.2) — é o
                        que dá o "resumo por pessoa" em Todos os
                        colaboradores; some quando a pessoa não tem meta
                        ou o período não inclui hoje. */}
                    {data.weeklyTargetInPeriod &&
                      p.targetStatus !== "NO_TARGET" && (
                        <p
                          className={`mt-0.5 text-[11px] ${WEEKLY_STATUS_META[p.targetStatus].text}`}
                        >
                          Meta {fmtMinutes(p.weeklyTargetMinutes ?? 0)} ·{" "}
                          {p.completionPercent}% ·{" "}
                          {WEEKLY_STATUS_META[p.targetStatus].label}
                        </p>
                      )}
                  </div>
                );
              })}
              {data.byExecutor
                .filter((row) => row.executor !== "HUMAN")
                .map((row) => {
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
              {data.byUser.length === 0 &&
                data.byExecutor.every((row) => row.seconds === 0) && (
                  <p className="py-2 text-center text-xs text-navy-100/30">
                    Nenhum tempo registrado neste período.
                  </p>
                )}
            </div>
          </div>

          {/* Evolução diária */}
          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <h2 className="mb-1 inline-flex items-center gap-2 text-sm font-semibold text-white">
              <BarChart3 className="h-4 w-4 text-orange-300" />
              Evolução diária
            </h2>
            <p className="mb-3 text-[11px] text-navy-100/40">
              {journeyPeriodLabel}
            </p>
            <DayChart days={data.byDay} emptyMessage={journeyEmptyMessage} />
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

          {/* Sessões — revisão e correção (cronômetro esquecido etc.) */}
          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <h2 className="mb-1 inline-flex items-center gap-2 text-sm font-semibold text-white">
              <History className="h-4 w-4 text-orange-300" />
              Sessões
              <span className="text-[11px] font-normal text-navy-100/40">
                ({data.sessions.length})
              </span>
            </h2>
            <p className="mb-3 text-xs text-navy-100/40">
              Esqueceu o cronômetro aberto? Corrija o horário da sessão — o
              motivo fica registrado.
            </p>
            {data.sessions.length === 0 ? (
              <p className="py-4 text-center text-xs text-navy-100/30">
                Nenhuma sessão registrada no período.
              </p>
            ) : (
              <div className="max-h-96 space-y-1.5 overflow-y-auto pr-1">
                {data.sessions.map((s) => {
                  const m = EXECUTOR_META[s.executor];
                  const Icon = m.icon;
                  const isHuman = s.executor === "HUMAN";
                  // Não classificado = HUMAN sem regular/overtime persistidos
                  // (histórico anterior à Fase 8.5, nunca inferido agora).
                  const unclassified =
                    isHuman &&
                    (s.regularSeconds == null || s.overtimeSeconds == null);
                  return (
                    <div
                      key={s.id}
                      className="flex items-center gap-3 rounded-lg border border-white/5 bg-navy-950/40 px-3 py-2"
                    >
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${m.chip}`}
                        title={EXECUTOR_LABELS[s.executor]}
                      >
                        <Icon className="h-2.5 w-2.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-white">
                          {s.taskTitle}
                          {s.performedByName && (
                            <span className="ml-1.5 font-normal text-navy-100/50">
                              · {s.performedByName}
                            </span>
                          )}
                        </p>
                        <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-navy-100/50">
                          {fmtSessionRange(s.startedAt, s.endedAt)}
                          {s.origin && (
                            <span className="rounded bg-white/5 px-1.5 py-0.5 text-navy-100/40">
                              {TIME_ENTRY_ORIGIN_LABELS[s.origin]}
                            </span>
                          )}
                          {s.createdByName && (
                            <span>registrado por {s.createdByName}</span>
                          )}
                          {s.autoStopped && (
                            <span className="inline-flex items-center gap-1 text-amber-300/80">
                              <AlarmClockOff className="h-3 w-3" />
                              fechada no fim do expediente
                            </span>
                          )}
                          {s.edited && s.editReason && (
                            <span className="text-violet-300/70">
                              corrigida · {s.editReason}
                            </span>
                          )}
                        </p>
                        {isHuman && (
                          <p className="mt-0.5 text-[11px] text-navy-100/40">
                            {unclassified ? (
                              "Não classificado"
                            ) : (
                              <>
                                Normal {fmtDuration(s.regularSeconds ?? 0)}
                                {(s.overtimeSeconds ?? 0) > 0 && (
                                  <>
                                    {" "}
                                    · Extra{" "}
                                    {fmtDuration(s.overtimeSeconds ?? 0)}
                                  </>
                                )}
                              </>
                            )}
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 text-sm font-semibold text-white">
                        {fmtDuration(s.seconds)}
                      </span>
                      {/* Correção só faz sentido pra HUMAN — AI/SYSTEM/
                          MONITORING não têm jornada humana nem passam pelas
                          regras de permissão/sobreposição desta interface. */}
                      {isHuman && (
                        <button
                          type="button"
                          onClick={() => setEditingSession(s)}
                          className="shrink-0 rounded-lg border border-white/10 p-1.5 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
                          title="Corrigir esta sessão"
                          aria-label="Corrigir sessão"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {editingSession && (
        <EditarSessaoModal
          session={editingSession}
          onClose={() => setEditingSession(null)}
          onSaved={() => {
            setEditingSession(null);
            load();
          }}
        />
      )}

      {showLancarHoras && (
        <LancarHorasModal
          currentUserId={currentUserId}
          currentUserName={currentUserName}
          isAdmin={isAdmin}
          onClose={() => setShowLancarHoras(false)}
          onSaved={() => {
            setShowLancarHoras(false);
            load();
          }}
        />
      )}

      {editingSchedule && scheduleTargetId && (
        <HorarioModal
          userId={scheduleTargetId}
          userName={scheduleTargetName}
          space={space.id}
          onClose={() => setEditingSchedule(false)}
          onSaved={() => setEditingSchedule(false)}
        />
      )}
    </div>
  );
}
