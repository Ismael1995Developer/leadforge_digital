"use client";

/**
 * Configurações → Usuários — painel de monitoramento.
 *
 * Cinco abas sobre as APIs já existentes (`/api/painel/monitoramento/*`).
 * Nenhum read-model novo: o que a tela mostra é exatamente o que o servidor
 * agregou, e a lista detalhada é paginada LÁ, não aqui.
 *
 * Duas grandezas aparecem lado a lado e NUNCA se somam:
 * - tempo ativo na plataforma (estimativa por heartbeat);
 * - horas registradas em tarefas (cronômetro/Jornada).
 * Elas têm rótulos e origens diferentes de propósito.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CircleDot,
  KeyRound,
  Loader2,
  LogIn,
  Monitor,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import {
  ReportBarChart,
  ReportEvolutionChart,
} from "@frontend/components/panel/relatorios/LazyReportCharts";
import { AUDIT_TYPE_LABELS } from "@backend/lib/auditoria/events";
import { formatActiveSeconds } from "@backend/lib/monitoramento/presence";
import { UsuariosView } from "./UsuariosView";

type Aba = "visao" | "usuarios" | "sessoes" | "atividades" | "acessos";

const ABAS: { id: Aba; label: string }[] = [
  { id: "visao", label: "Visão Geral" },
  { id: "usuarios", label: "Usuários" },
  { id: "sessoes", label: "Sessões" },
  { id: "atividades", label: "Atividades" },
  { id: "acessos", label: "Logs de acesso" },
];

const PERIODOS = [
  { id: "hoje", label: "Hoje", dias: 0 },
  { id: "7d", label: "7 dias", dias: 6 },
  { id: "30d", label: "30 dias", dias: 29 },
  { id: "ano", label: "Ano", dias: 364 },
];

const STATUS_VIEW = {
  ONLINE: { label: "Online", cor: "text-emerald-300", ponto: "bg-emerald-400" },
  INATIVO: { label: "Inativo", cor: "text-amber-300", ponto: "bg-amber-400" },
  OFFLINE: {
    label: "Offline",
    cor: "text-navy-100/40",
    ponto: "bg-navy-100/30",
  },
} as const;

type Status = keyof typeof STATUS_VIEW;

function iso(d: Date) {
  return d.toISOString().slice(0, 10);
}

function horario(valor: string | null) {
  if (!valor) return "—";
  return new Date(valor).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Hook de busca com os três estados que a tela precisa mostrar. */
function useApi<T>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(Boolean(url));
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!url) return;
    setLoading(true);
    setError(null);
    fetch(url)
      .then(async (r) => {
        const json = await r.json().catch(() => null);
        if (!r.ok) throw new Error(json?.error ?? "Falha ao carregar.");
        return json as T;
      })
      .then(setData)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, [url]);

  useEffect(load, [load]);
  return { data, loading, error, reload: load };
}

function Estado({
  loading,
  error,
  vazio,
  onRetry,
  children,
}: {
  loading: boolean;
  error: string | null;
  vazio?: boolean;
  onRetry?: () => void;
  children: React.ReactNode;
}) {
  if (loading) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-navy-100/50">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        Carregando…
      </div>
    );
  }
  if (error) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-red-500/30 bg-red-500/10 p-4"
      >
        <p className="flex items-center gap-2 text-sm text-red-300">
          <AlertTriangle className="h-4 w-4" aria-hidden />
          {error}
        </p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-navy-100/70 hover:bg-white/5"
          >
            Tentar de novo
          </button>
        )}
      </div>
    );
  }
  if (vazio) {
    return (
      <p className="rounded-xl border border-dashed border-white/10 p-6 text-center text-sm text-navy-100/50">
        Nada registrado neste período.
      </p>
    );
  }
  return <>{children}</>;
}

function Indicador({
  icone: Icone,
  titulo,
  valor,
  detalhe,
}: {
  icone: typeof Users;
  titulo: string;
  valor: string | number;
  detalhe?: string;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-3">
      <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-navy-100/50">
        <Icone className="h-3.5 w-3.5" aria-hidden />
        {titulo}
      </p>
      <p className="mt-1 text-2xl font-bold text-white">{valor}</p>
      {detalhe && <p className="text-[11px] text-navy-100/40">{detalhe}</p>}
    </div>
  );
}

interface ResumoDTO {
  indicadores: {
    cadastrados: number;
    ativos: number;
    inativos: number;
    online: number;
    emEspera: number;
    offline: number;
    sessoesAtivas: number;
    tarefasConcluidas: number;
    tempoAtivoSegundos: number;
    horasTarefasSegundos: number;
  };
  tenant: { id: string; crossTenant: boolean };
  usuarios: {
    id: string;
    name: string;
    email: string;
    role: string;
    active: boolean;
    spaces: string[];
    lastLoginAt: string | null;
    presence: { status: Status; lastSeenAt: string | null; devices: number };
  }[];
  series: {
    atividadesPorDia: { key: string; count: number }[];
    atividadesPorModulo: { key: string; count: number }[];
    atividadesPorUsuario: { key: string; count: number }[];
    acessosPorDia: { key: string; count: number }[];
    tempoAtivoPorDia: { day: string; userId: string; activeSeconds: number }[];
  };
}

export function MonitoramentoPanel() {
  const [aba, setAba] = useState<Aba>("visao");
  const [periodo, setPeriodo] = useState("30d");

  const range = useMemo(() => {
    const preset = PERIODOS.find((p) => p.id === periodo) ?? PERIODOS[2];
    const ate = new Date();
    const de = new Date(ate.getTime() - preset.dias * 24 * 3600 * 1000);
    return `de=${iso(de)}&ate=${iso(ate)}`;
  }, [periodo]);

  const resumo = useApi<ResumoDTO>(`/api/painel/monitoramento/resumo?${range}`);

  const nomePorId = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const u of resumo.data?.usuarios ?? []) mapa.set(u.id, u.name);
    return mapa;
  }, [resumo.data]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Monitoramento de usuários"
          className="flex flex-wrap gap-1"
        >
          {ABAS.map((a) => (
            <button
              key={a.id}
              role="tab"
              aria-selected={aba === a.id}
              onClick={() => setAba(a.id)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
                aba === a.id
                  ? "bg-white/10 text-white"
                  : "text-navy-100/60 hover:bg-white/5 hover:text-white"
              }`}
            >
              {a.label}
            </button>
          ))}
        </div>
        {aba !== "usuarios" && (
          <div className="flex flex-wrap gap-1">
            {PERIODOS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriodo(p.id)}
                className={`rounded-lg px-2.5 py-1 text-xs ${
                  periodo === p.id
                    ? "bg-white/10 text-white"
                    : "text-navy-100/50 hover:bg-white/5"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {aba === "visao" && <VisaoGeral resumo={resumo} nomePorId={nomePorId} />}
      {aba === "usuarios" && <UsuariosView />}
      {aba === "sessoes" && (
        <Sessoes
          usuarios={resumo.data?.usuarios ?? []}
          onChange={resumo.reload}
        />
      )}
      {aba === "atividades" && (
        <Atividades range={range} nomePorId={nomePorId} />
      )}
      {aba === "acessos" && <Acessos range={range} nomePorId={nomePorId} />}
    </div>
  );
}

function VisaoGeral({
  resumo,
  nomePorId,
}: {
  resumo: ReturnType<typeof useApi<ResumoDTO>>;
  nomePorId: Map<string, string>;
}) {
  const d = resumo.data;
  return (
    <Estado
      loading={resumo.loading}
      error={resumo.error}
      onRetry={resumo.reload}
    >
      {d && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Indicador
              icone={CircleDot}
              titulo="Online agora"
              valor={d.indicadores.online}
              detalhe={`${d.indicadores.emEspera} inativos · ${d.indicadores.offline} offline`}
            />
            <Indicador
              icone={Monitor}
              titulo="Sessões ativas"
              valor={d.indicadores.sessoesAtivas}
            />
            <Indicador
              icone={Users}
              titulo="Usuários"
              valor={d.indicadores.cadastrados}
              detalhe={`${d.indicadores.ativos} ativos · ${d.indicadores.inativos} desligados`}
            />
            <Indicador
              icone={Activity}
              titulo="Tarefas concluídas"
              valor={d.indicadores.tarefasConcluidas}
            />
          </div>

          {/* As duas grandezas de tempo, lado a lado e rotuladas — nunca
              somadas nem apresentadas como equivalentes. */}
          <div className="grid gap-3 sm:grid-cols-2">
            <Indicador
              icone={Monitor}
              titulo="Tempo ativo na plataforma"
              valor={formatActiveSeconds(d.indicadores.tempoAtivoSegundos)}
              detalhe="Estimativa de uso, medida por presença"
            />
            <Indicador
              icone={Activity}
              titulo="Horas registradas em tarefas"
              valor={formatActiveSeconds(d.indicadores.horasTarefasSegundos)}
              detalhe="Cronômetro da Jornada — não é tempo de tela"
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-white/10 bg-white/5 p-3">
              <h3 className="mb-2 text-sm font-semibold text-white">
                Atividades por dia
              </h3>
              {d.series.atividadesPorDia.length === 0 ? (
                <p className="text-sm text-navy-100/40">
                  Nada registrado neste período.
                </p>
              ) : (
                <ReportEvolutionChart
                  points={d.series.atividadesPorDia.map((p) => ({
                    label: p.key,
                    values: [p.count],
                  }))}
                  series={["Atividades"]}
                  ariaLabel="Atividades por dia"
                />
              )}
            </section>

            <section className="rounded-xl border border-white/10 bg-white/5 p-3">
              <h3 className="mb-2 text-sm font-semibold text-white">
                Acessos por dia
              </h3>
              {d.series.acessosPorDia.length === 0 ? (
                <p className="text-sm text-navy-100/40">
                  Nenhum acesso neste período.
                </p>
              ) : (
                <ReportEvolutionChart
                  points={d.series.acessosPorDia.map((p) => ({
                    label: p.key,
                    values: [p.count],
                  }))}
                  series={["Acessos"]}
                  ariaLabel="Acessos por dia"
                />
              )}
            </section>

            <section className="rounded-xl border border-white/10 bg-white/5 p-3">
              <h3 className="mb-2 text-sm font-semibold text-white">
                Atividades por módulo
              </h3>
              {d.series.atividadesPorModulo.length === 0 ? (
                <p className="text-sm text-navy-100/40">Sem dados.</p>
              ) : (
                <ReportBarChart
                  rows={d.series.atividadesPorModulo.map((m) => ({
                    label: m.key,
                    values: [m.count],
                  }))}
                  series={["Atividades"]}
                  ariaLabel="Atividades por módulo"
                />
              )}
            </section>

            <section className="rounded-xl border border-white/10 bg-white/5 p-3">
              <h3 className="mb-2 text-sm font-semibold text-white">
                Atividades por usuário
              </h3>
              {d.series.atividadesPorUsuario.length === 0 ? (
                <p className="text-sm text-navy-100/40">Sem dados.</p>
              ) : (
                <ReportBarChart
                  rows={d.series.atividadesPorUsuario.map((u) => ({
                    label: nomePorId.get(u.key) ?? "—",
                    values: [u.count],
                  }))}
                  series={["Atividades"]}
                  ariaLabel="Atividades por usuário"
                />
              )}
            </section>
          </div>

          <section className="rounded-xl border border-white/10 bg-white/5">
            <h3 className="border-b border-white/10 p-3 text-sm font-semibold text-white">
              Status agora
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="text-left text-[11px] uppercase tracking-wider text-navy-100/40">
                  <tr>
                    <th className="p-3">Usuário</th>
                    <th className="p-3">Acesso</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Última atividade</th>
                  </tr>
                </thead>
                <tbody>
                  {d.usuarios.map((u) => {
                    const view = STATUS_VIEW[u.presence.status];
                    return (
                      <tr key={u.id} className="border-t border-white/5">
                        <td className="p-3">
                          <p className="font-medium text-white">{u.name}</p>
                          <p className="text-[11px] text-navy-100/40">
                            {u.email}
                          </p>
                        </td>
                        <td className="p-3 text-navy-100/60">
                          {u.role === "admin" ? "Administrador" : "Colaborador"}
                          {!u.active && " · desligado"}
                        </td>
                        <td className={`p-3 ${view.cor}`}>
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              className={`h-2 w-2 rounded-full ${view.ponto}`}
                              aria-hidden
                            />
                            {view.label}
                          </span>
                        </td>
                        <td className="p-3 text-navy-100/60">
                          {horario(u.presence.lastSeenAt ?? u.lastLoginAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </Estado>
  );
}

interface SessaoDTO {
  id: string;
  userId: string;
  client: string | null;
  ip: string | null;
  space: string | null;
  startedAt: string;
  lastSeenAt: string;
  activeSeconds: number;
  status: Status;
  current: boolean;
}

function Sessoes({
  usuarios,
  onChange,
}: {
  usuarios: ResumoDTO["usuarios"];
  onChange: () => void;
}) {
  const { data, loading, error, reload } = useApi<{ sessions: SessaoDTO[] }>(
    "/api/painel/monitoramento/sessoes",
  );
  const [encerrando, setEncerrando] = useState<string | null>(null);
  const nome = (id: string) =>
    usuarios.find((u) => u.id === id)?.name ?? "Usuário";

  async function encerrar(userId: string) {
    const confirmado = window.confirm(
      `Encerrar todas as sessões de ${nome(userId)}?\n\n` +
        "Vale para todos os dispositivos dessa pessoa — o acesso atual dela " +
        "cai e será preciso entrar de novo.\n\n" +
        "A desconexão pode levar até 1 minuto.",
    );
    if (!confirmado) return;
    setEncerrando(userId);
    try {
      const res = await fetch("/api/painel/monitoramento/sessoes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error ?? "Não foi possível encerrar.");
      toast.success("Sessões encerradas. A desconexão leva até 1 minuto.");
      reload();
      onChange();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setEncerrando(null);
    }
  }

  return (
    <Estado
      loading={loading}
      error={error}
      onRetry={reload}
      vazio={data?.sessions.length === 0}
    >
      <div className="space-y-2">
        <p className="text-[11px] text-navy-100/40">
          Uma linha por dispositivo — abas do mesmo navegador contam como uma
          sessão só.
        </p>
        <div className="overflow-x-auto rounded-xl border border-white/10 bg-white/5">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wider text-navy-100/40">
              <tr>
                <th className="p-3">Usuário</th>
                <th className="p-3">Dispositivo</th>
                <th className="p-3">Origem</th>
                <th className="p-3">Início</th>
                <th className="p-3">Último sinal</th>
                <th className="p-3">Situação</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {(data?.sessions ?? []).map((s) => (
                <tr key={s.id} className="border-t border-white/5">
                  <td className="p-3 text-white">
                    {nome(s.userId)}
                    {s.current && (
                      <span className="ml-2 rounded-full border border-emerald-400/40 px-2 py-0.5 text-[10px] text-emerald-200">
                        esta sessão
                      </span>
                    )}
                  </td>
                  <td className="p-3 text-navy-100/60">{s.client ?? "—"}</td>
                  <td className="p-3 text-navy-100/60">{s.ip ?? "—"}</td>
                  <td className="p-3 text-navy-100/60">
                    {horario(s.startedAt)}
                  </td>
                  <td className="p-3 text-navy-100/60">
                    {horario(s.lastSeenAt)}
                  </td>
                  <td className={`p-3 ${STATUS_VIEW[s.status].cor}`}>
                    {STATUS_VIEW[s.status].label}
                  </td>
                  <td className="p-3 text-right">
                    <button
                      type="button"
                      onClick={() => encerrar(s.userId)}
                      disabled={encerrando === s.userId}
                      className="rounded-lg border border-white/10 px-2.5 py-1 text-xs text-navy-100/70 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
                    >
                      {encerrando === s.userId
                        ? "Encerrando…"
                        : "Encerrar todas as sessões"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Estado>
  );
}

interface AtividadeDTO {
  id: string;
  createdAt: string;
  userId: string | null;
  actorName: string | null;
  space: string | null;
  type: string;
  module: string;
  entity: string | null;
  entityId: string | null;
  result: string;
  durationMs: number | null;
  changes: { field: string; from: unknown; to: unknown }[] | null;
}

function Atividades({
  range,
  nomePorId,
}: {
  range: string;
  nomePorId: Map<string, string>;
}) {
  const [page, setPage] = useState(1);
  const [modulo, setModulo] = useState("");
  const [aberto, setAberto] = useState<string | null>(null);
  const qs = `${range}&pagina=${page}${modulo ? `&modulo=${modulo}` : ""}`;
  const { data, loading, error, reload } = useApi<{
    items: AtividadeDTO[];
    page: number;
    pageSize: number;
    total: number;
  }>(`/api/painel/monitoramento/atividades?${qs}`);

  const paginas = data ? Math.ceil(data.total / data.pageSize) : 1;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Filtrar por módulo"
          value={modulo}
          onChange={(e) => {
            setModulo(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-sm text-white"
        >
          <option value="">Todos os módulos</option>
          {[
            "acesso",
            "usuarios",
            "tarefas",
            "planejamentos",
            "tickets",
            "relatorios",
            "configuracoes",
          ].map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        {data && (
          <span className="text-[11px] text-navy-100/40">
            {data.total} evento(s)
          </span>
        )}
      </div>

      <Estado
        loading={loading}
        error={error}
        onRetry={reload}
        vazio={data?.items.length === 0}
      >
        <div className="overflow-x-auto rounded-xl border border-white/10 bg-white/5">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wider text-navy-100/40">
              <tr>
                <th className="p-3">Data/hora</th>
                <th className="p-3">Usuário</th>
                <th className="p-3">Espaço</th>
                <th className="p-3">Módulo</th>
                <th className="p-3">Ação</th>
                <th className="p-3">Entidade</th>
                <th className="p-3">Resultado</th>
                <th className="p-3">Tempo medido</th>
              </tr>
            </thead>
            <tbody>
              {(data?.items ?? []).map((a) => (
                <>
                  <tr
                    key={a.id}
                    className="cursor-pointer border-t border-white/5 hover:bg-white/5"
                    onClick={() => setAberto(aberto === a.id ? null : a.id)}
                  >
                    <td className="p-3 text-navy-100/60">
                      {horario(a.createdAt)}
                    </td>
                    <td className="p-3 text-white">
                      {a.actorName ??
                        (a.userId ? nomePorId.get(a.userId) : null) ??
                        "—"}
                    </td>
                    <td className="p-3 text-navy-100/60">{a.space ?? "—"}</td>
                    <td className="p-3 text-navy-100/60">{a.module}</td>
                    <td className="p-3 text-navy-100/80">
                      {AUDIT_TYPE_LABELS[
                        a.type as keyof typeof AUDIT_TYPE_LABELS
                      ] ?? a.type}
                    </td>
                    <td className="p-3 text-navy-100/60">{a.entity ?? "—"}</td>
                    <td className="p-3">
                      <span
                        className={
                          a.result === "OK"
                            ? "text-emerald-300"
                            : a.result === "DENIED"
                              ? "text-amber-300"
                              : "text-red-300"
                        }
                      >
                        {a.result}
                      </span>
                    </td>
                    <td className="p-3 text-navy-100/60">
                      {/* Só mostra duração quando o serviço mediu de verdade —
                          nunca a diferença entre dois eventos. */}
                      {a.durationMs != null
                        ? `${Math.round(a.durationMs / 1000)}s`
                        : "Não medido"}
                    </td>
                  </tr>
                  {aberto === a.id && a.changes && a.changes.length > 0 && (
                    <tr key={`${a.id}-detalhe`} className="bg-navy-950/40">
                      <td colSpan={8} className="p-3">
                        <ul className="space-y-1 text-xs text-navy-100/70">
                          {a.changes.map((c) => (
                            <li key={c.field}>
                              <strong className="text-white">{c.field}</strong>:{" "}
                              {String(c.from ?? "—")} → {String(c.to ?? "—")}
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  )}
                </>
              ))}
            </tbody>
          </table>
        </div>
      </Estado>

      {data && paginas > 1 && (
        <div className="flex items-center justify-end gap-2 text-xs">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
            className="rounded-lg border border-white/10 px-2.5 py-1 text-navy-100/70 disabled:opacity-40"
          >
            Anterior
          </button>
          <span className="text-navy-100/50">
            {page} de {paginas}
          </span>
          <button
            type="button"
            disabled={page >= paginas}
            onClick={() => setPage((p) => p + 1)}
            className="rounded-lg border border-white/10 px-2.5 py-1 text-navy-100/70 disabled:opacity-40"
          >
            Próxima
          </button>
        </div>
      )}
    </div>
  );
}

interface AcessoDTO {
  id: string;
  createdAt: string;
  userId: string | null;
  emailAttempted: string | null;
  kind: string;
  ip: string | null;
  client: string | null;
}

const ACESSO_LABEL: Record<string, string> = {
  LOGIN_SUCCESS: "Entrou",
  LOGIN_FAILED: "Falha de autenticação",
  LOGOUT: "Saiu",
  SESSION_REVOKED: "Sessão encerrada por administrador",
};

function Acessos({
  range,
  nomePorId,
}: {
  range: string;
  nomePorId: Map<string, string>;
}) {
  const [page, setPage] = useState(1);
  const [tipo, setTipo] = useState("");
  const qs = `${range}&pagina=${page}${tipo ? `&tipo=${tipo}` : ""}`;
  const { data, loading, error, reload } = useApi<{
    items: AcessoDTO[];
    page: number;
    pageSize: number;
    total: number;
  }>(`/api/painel/monitoramento/acessos?${qs}`);
  const paginas = data ? Math.ceil(data.total / data.pageSize) : 1;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Filtrar por tipo de acesso"
          value={tipo}
          onChange={(e) => {
            setTipo(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-sm text-white"
        >
          <option value="">Todos os tipos</option>
          {Object.entries(ACESSO_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        {data && (
          <span className="text-[11px] text-navy-100/40">
            {data.total} registro(s)
          </span>
        )}
      </div>

      <Estado
        loading={loading}
        error={error}
        onRetry={reload}
        vazio={data?.items.length === 0}
      >
        <div className="overflow-x-auto rounded-xl border border-white/10 bg-white/5">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wider text-navy-100/40">
              <tr>
                <th className="p-3">Data/hora</th>
                <th className="p-3">Usuário</th>
                <th className="p-3">Evento</th>
                <th className="p-3">Origem</th>
                <th className="p-3">Dispositivo</th>
              </tr>
            </thead>
            <tbody>
              {(data?.items ?? []).map((a) => (
                <tr key={a.id} className="border-t border-white/5">
                  <td className="p-3 text-navy-100/60">
                    {horario(a.createdAt)}
                  </td>
                  <td className="p-3 text-white">
                    {a.userId
                      ? (nomePorId.get(a.userId) ?? "—")
                      : (a.emailAttempted ?? "—")}
                  </td>
                  <td className="p-3">
                    <span
                      className={
                        a.kind === "LOGIN_FAILED"
                          ? "text-red-300"
                          : "text-navy-100/80"
                      }
                    >
                      {a.kind === "LOGIN_SUCCESS" && (
                        <LogIn
                          className="mr-1 inline h-3.5 w-3.5"
                          aria-hidden
                        />
                      )}
                      {a.kind === "SESSION_REVOKED" && (
                        <KeyRound
                          className="mr-1 inline h-3.5 w-3.5"
                          aria-hidden
                        />
                      )}
                      {ACESSO_LABEL[a.kind] ?? a.kind}
                    </span>
                  </td>
                  <td className="p-3 text-navy-100/60">{a.ip ?? "—"}</td>
                  <td className="p-3 text-navy-100/60">{a.client ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Estado>

      {data && paginas > 1 && (
        <div className="flex items-center justify-end gap-2 text-xs">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
            className="rounded-lg border border-white/10 px-2.5 py-1 text-navy-100/70 disabled:opacity-40"
          >
            Anterior
          </button>
          <span className="text-navy-100/50">
            {page} de {paginas}
          </span>
          <button
            type="button"
            disabled={page >= paginas}
            onClick={() => setPage((p) => p + 1)}
            className="rounded-lg border border-white/10 px-2.5 py-1 text-navy-100/70 disabled:opacity-40"
          >
            Próxima
          </button>
        </div>
      )}
    </div>
  );
}
