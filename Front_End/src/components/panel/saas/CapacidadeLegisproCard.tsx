"use client";

import { useCallback, useEffect, useState } from "react";

import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import {
  isCapacityV2,
  type LegisproCapacity,
} from "@backend/lib/saas-legispro-bridge/capacity";

type Result =
  | { kind: "ok"; capacity: LegisproCapacity }
  | { kind: "bridge_off" }
  | { kind: "unreachable" }
  | { kind: "rejected"; status: number };

const STALE_MS = 3 * 60 * 1000;
const PEAK_TARGET = 150;

const LEVEL_TEXT = {
  normal: "Dentro da folga.",
  atencao: "Chegando na capacidade.",
  critico: "Crítico. O painel pode ficar lento.",
} as const;

function percent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

function isStale(checkedAt: string, now: number): boolean {
  const at = Date.parse(checkedAt);
  return !Number.isFinite(at) || now - at > STALE_MS;
}

function describe(result: Result, now: number): { text: string; tone: string } {
  if (result.kind === "bridge_off") {
    return {
      text: "A leitura não veio: a ponte com o LegisPro está desligada.",
      tone: "text-amber-200",
    };
  }
  if (result.kind === "unreachable") {
    return {
      text: "A leitura não veio: o LegisPro está fora do ar.",
      tone: "text-amber-200",
    };
  }
  if (result.kind === "rejected") {
    return {
      text: "A leitura não veio: o LegisPro recusou a consulta.",
      tone: "text-amber-200",
    };
  }
  if (isStale(result.capacity.checkedAt, now)) {
    return {
      text: "Indisponível. A última leitura passou de 3 minutos.",
      tone: "text-amber-200",
    };
  }
  const tone =
    result.capacity.level === "normal"
      ? "text-emerald-300"
      : result.capacity.level === "atencao"
        ? "text-amber-200"
        : "text-red-300";
  return { text: LEVEL_TEXT[result.capacity.level], tone };
}

function Bar({ ratio }: { ratio: number }) {
  const width = Math.max(0, Math.min(100, Math.round(ratio * 100)));
  const color =
    ratio >= 0.95
      ? "bg-red-400"
      : ratio >= 0.8
        ? "bg-amber-300"
        : "bg-emerald-400";
  return (
    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10">
      <div className={`h-full ${color}`} style={{ width: `${width}%` }} />
    </div>
  );
}

function Metric({
  label,
  value,
  ratio,
  note,
}: {
  label: string;
  value: string;
  ratio: number | null;
  note?: string;
}) {
  return (
    <div className="text-sm">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-navy-100/70">{label}</span>
        <span>{value}</span>
      </div>
      {ratio == null ? null : <Bar ratio={ratio} />}
      {note ? <p className="mt-0.5 text-xs text-navy-100/50">{note}</p> : null}
    </div>
  );
}

function poolDisplay(capacity: LegisproCapacity): {
  value: string;
  ratio: number | null;
  note?: string;
} {
  if (isCapacityV2(capacity)) {
    if (capacity.prismaPool.status === "indisponivel") {
      return {
        value: "Ocupação indisponível",
        ratio: null,
        note:
          capacity.prismaPool.limit == null
            ? "Sem fonte confiável da ocupação do pool."
            : `Limite configurado: ${capacity.prismaPool.limit}. Sem ocupação medida.`,
      };
    }
    if (capacity.prismaPool.occupancy == null) {
      return { value: "Ocupação indisponível", ratio: null };
    }
    return {
      value: percent(capacity.prismaPool.occupancy),
      ratio: capacity.prismaPool.occupancy,
    };
  }
  if (!capacity.pool) return { value: "Sem leitura", ratio: null };
  return {
    value: `${capacity.pool.active} / ${capacity.pool.max}`,
    ratio: capacity.pool.ratio,
  };
}

function postgresDisplay(capacity: LegisproCapacity): {
  value: string;
  ratio: number | null;
  note?: string;
} {
  if (isCapacityV2(capacity)) {
    if (capacity.collection.database === "falhou") {
      return {
        value: "Coleta falhou",
        ratio: null,
        note: "Não é utilização zero.",
      };
    }
    if (!capacity.postgres) {
      return { value: "Sem leitura", ratio: null };
    }
    return {
      value: `${capacity.postgres.open} / ${capacity.postgres.max}`,
      ratio: capacity.postgres.ratio,
      note: "Conexões abertas no servidor (não ocupadas).",
    };
  }
  if (!capacity.database) return { value: "Sem leitura", ratio: null };
  return {
    value: `${capacity.database.active} / ${capacity.database.max}`,
    ratio: capacity.database.ratio,
  };
}

/** Capacidade do processo do LegisPro. Sem nome de escritório nem de pessoa. */
export function CapacidadeLegisproCard() {
  const [result, setResult] = useState<Result | null>(null);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [range, setRange] = useState<"hours" | "days7" | "days30">("hours");
  const [simCeiling, setSimCeiling] = useState(100);
  const [simPeople, setSimPeople] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/saas/admin/capacidade", {
        cache: "no-store",
      });
      setResult(response.ok ? ((await response.json()) as Result) : null);
    } catch {
      setResult({ kind: "unreachable" });
    } finally {
      setLoading(false);
      setNow(Date.now());
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const state = result ? describe(result, now) : null;
  const capacity = result?.kind === "ok" ? result.capacity : null;
  const stale = capacity ? isStale(capacity.checkedAt, now) : false;
  const history = capacity?.history;
  const points = history ? history[range] : [];
  const maxPoint = Math.max(1, ...points.map((point) => point.online));
  const simOccupancy = simPeople / simCeiling;
  const pool = capacity ? poolDisplay(capacity) : null;
  const postgres = capacity ? postgresDisplay(capacity) : null;
  const v2 = capacity && isCapacityV2(capacity) ? capacity : null;

  return (
    <Card className="border-white/10 bg-white/5">
      <CardContent className="space-y-4 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">
              LegisPro — Capacidade operacional
            </h2>
            <p className="text-xs text-navy-100/60">
              Leitura do processo. A meta configurada não é teste de carga.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => void load()}
          >
            {loading ? "Lendo…" : "Atualizar"}
          </Button>
        </div>
        {state ? (
          <p role="status" className={`text-sm ${state.tone}`}>
            {state.text}
          </p>
        ) : (
          <p className="text-sm text-navy-100/60">Lendo o servidor…</p>
        )}
        {stale && capacity ? (
          <p className="text-xs text-amber-200">
            Métricas desatualizadas. Última leitura:{" "}
            {new Date(capacity.checkedAt).toLocaleString("pt-BR")}.
          </p>
        ) : null}
        {v2 && v2.levelReasons.length > 0 && !stale ? (
          <ul className="list-disc space-y-1 pl-5 text-sm text-navy-100/80">
            {v2.levelReasons.map((reason) => (
              <li key={`${reason.metric}-${reason.level}`}>
                {reason.level === "critico" ? "Crítico" : "Atenção"} (
                {reason.metric}): {reason.detail}
              </li>
            ))}
          </ul>
        ) : null}
        {capacity ? (
          <>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-navy-100/60">Usuários online</dt>
                <dd className="text-2xl font-semibold">{capacity.online}</dd>
                <dd className="text-xs text-navy-100/50">Últimos 2 minutos</dd>
              </div>
              <div>
                <dt className="text-navy-100/60">Capacidade configurada</dt>
                <dd className="text-2xl font-semibold">
                  {capacity.configuredCeiling}
                </dd>
                <dd className="text-xs text-navy-100/50">
                  Meta de simultâneos, ainda não é prova
                </dd>
              </div>
              <div>
                <dt className="text-navy-100/60">Folga estimada</dt>
                <dd className="text-2xl font-semibold text-emerald-300">
                  {percent(capacity.available)}
                </dd>
                <dd className="text-xs text-navy-100/50">
                  Pela quantidade de pessoas, não pelo teste
                </dd>
              </div>
              <div>
                <dt className="text-navy-100/60">Pico online em 24 h</dt>
                <dd className="text-2xl font-semibold">
                  {history?.peak24h ?? "Sem histórico"}
                </dd>
              </div>
            </dl>
            <p className="text-sm text-navy-100/70">
              Capacidade comprovada:{" "}
              {capacity.validatedCeiling == null
                ? "ainda não há teste de carga aprovado."
                : `${capacity.validatedCeiling} simultâneos.`}
            </p>
            <div className="space-y-3 border-t border-white/10 pt-3">
              <h3 className="text-sm font-medium">Recursos</h3>
              <Metric
                label="CPU do app"
                value={
                  capacity.cpu ? percent(capacity.cpu.ratio) : "Sem leitura"
                }
                ratio={capacity.cpu?.ratio ?? null}
              />
              <Metric
                label="Memória da aplicação"
                value={`${capacity.memory.usedMb} / ${capacity.memory.limitMb} MB`}
                ratio={capacity.memory.ratio}
              />
              <Metric
                label="PostgreSQL — conexões"
                value={postgres?.value ?? "Sem leitura"}
                ratio={postgres?.ratio ?? null}
                note={postgres?.note}
              />
              {v2 ? (
                <Metric
                  label="Conexões da aplicação"
                  value={
                    v2.collection.database === "falhou"
                      ? "Coleta falhou"
                      : v2.application
                        ? `${v2.application.open} abertas · ${v2.application.active} ativas · ${v2.application.idle} ociosas · ${v2.application.waitingLocks} em lock`
                        : "Sem leitura"
                  }
                  ratio={null}
                  note={
                    v2.application
                      ? `${v2.application.idleInTransaction} ociosas em transação`
                      : undefined
                  }
                />
              ) : null}
              <Metric label="Redis" value="Não adotado" ratio={null} />
              <Metric
                label="Pool Prisma"
                value={pool?.value ?? "Sem leitura"}
                ratio={pool?.ratio ?? null}
                note={pool?.note}
              />
            </div>
            <dl className="grid gap-3 border-t border-white/10 pt-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-navy-100/60">Latência P95 do dashboard</dt>
                <dd>
                  {capacity.traffic
                    ? `${Math.round(capacity.traffic.p95Ms)} ms`
                    : "Sem amostras"}
                </dd>
              </div>
              <div>
                <dt className="text-navy-100/60">Latência P99 do dashboard</dt>
                <dd>
                  {capacity.traffic
                    ? `${Math.round(capacity.traffic.p99Ms)} ms`
                    : "Sem amostras"}
                </dd>
              </div>
              <div>
                <dt className="text-navy-100/60">Pedidos por segundo</dt>
                <dd>
                  {capacity.traffic
                    ? capacity.traffic.rps.toFixed(2)
                    : "Sem amostras"}
                </dd>
              </div>
              <div>
                <dt className="text-navy-100/60">Taxa de erros</dt>
                <dd>
                  {capacity.traffic
                    ? percent(capacity.traffic.errorRatio)
                    : "Sem amostras"}
                </dd>
              </div>
              <div>
                <dt className="text-navy-100/60">Event loop</dt>
                <dd>{capacity.eventLoopMs} ms</dd>
              </div>
              <div>
                <dt className="text-navy-100/60">Jobs do SIJ</dt>
                <dd>
                  {v2?.collection.jobs === "falhou"
                    ? "Coleta falhou"
                    : capacity.jobs
                      ? `${capacity.jobs.pending} na fila, ${capacity.jobs.running} rodando, ${capacity.jobs.failed} falhas em 24 h`
                      : "Sem leitura"}
                </dd>
              </div>
            </dl>
            <div className="space-y-2 border-t border-white/10 pt-3">
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["hours", "24 horas"],
                    ["days7", "7 dias"],
                    ["days30", "30 dias"],
                  ] as const
                ).map(([key, label]) => (
                  <Button
                    key={key}
                    type="button"
                    size="sm"
                    variant={range === key ? "secondary" : "outline"}
                    onClick={() => setRange(key)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
              {history == null ? (
                <p className="text-sm text-navy-100/60">
                  Histórico sem leitura.
                </p>
              ) : points.length === 0 ? (
                <p className="text-sm text-navy-100/60">
                  O histórico começa na primeira leitura gravada.
                </p>
              ) : (
                <div className="flex h-16 items-end gap-1" aria-hidden="true">
                  {points.map((point) => (
                    <div
                      key={point.at}
                      title={`${point.online} online`}
                      className="flex-1 rounded-sm bg-emerald-400/80"
                      style={{
                        height: `${Math.max(8, (point.online / maxPoint) * 100)}%`,
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
            <p className="text-xs text-navy-100/50">
              Última leitura:{" "}
              {new Date(capacity.checkedAt).toLocaleString("pt-BR")}
              {stale ? " (desatualizada)" : ""}
            </p>
            <div className="space-y-3 border-t border-white/10 pt-3">
              <h3 className="text-sm font-medium">Simulador de ocupação</h3>
              <p className="text-xs text-navy-100/60">
                Conta pessoas contra um teto escolhido aqui. Não mede CPU,
                memória nem substitui o teste de carga.
              </p>
              <div className="flex flex-wrap gap-2">
                {[100, 250, 500, 1000].map((preset) => (
                  <Button
                    key={preset}
                    type="button"
                    size="sm"
                    variant={simCeiling === preset ? "secondary" : "outline"}
                    onClick={() => {
                      setSimCeiling(preset);
                      setSimPeople((current) => Math.min(current, preset));
                    }}
                  >
                    {preset.toLocaleString("pt-BR")}
                  </Button>
                ))}
              </div>
              <label className="block text-sm">
                <span className="flex justify-between text-navy-100/70">
                  Pessoas simultâneas
                  <span>{simPeople}</span>
                </span>
                <input
                  className="mt-2 w-full"
                  type="range"
                  min={0}
                  max={simCeiling}
                  value={simPeople}
                  onChange={(event) => setSimPeople(Number(event.target.value))}
                />
              </label>
              <p className="text-sm">
                Ocupação estimada: {percent(simOccupancy)}. Vagas neste cenário:{" "}
                {Math.max(0, simCeiling - simPeople)}. Meta de teste de pico:{" "}
                {PEAK_TARGET}, ainda sem resultado.
              </p>
              <p className="text-xs text-navy-100/60">
                O cadastro de clientes não fica limitado a este teto. Ele mede
                quem está usando o painel ao mesmo tempo.
              </p>
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
