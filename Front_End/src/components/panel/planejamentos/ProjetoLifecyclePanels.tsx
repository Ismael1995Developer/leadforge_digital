"use client";

/**
 * Painéis do ciclo de vida: Definição (BACKLOG), Planejamento técnico,
 * Beta/Garantia fees, aprovação e conclusão (CLOSING).
 */

import Link from "next/link";
import { useState, type ReactNode } from "react";
import type { ProjectLifecycleDTO } from "@backend/lib/planejamentos/planning-lifecycle";
import {
  planningEstimateRows,
  PLANNING_ESTIMATE_NOTICE,
  PROJECT_RATE_REQUIRED_MESSAGE,
  requiresProjectRate,
} from "@backend/lib/planejamentos/planning-finance";
import {
  DEPENDENCY_TYPE_LABEL,
  RISK_LEVEL_LABEL,
} from "@backend/lib/planejamentos/planning-approval-document";
import {
  PLANNING_CLIENT_EMAIL_REQUIRED_MESSAGE,
  PLANNING_CLIENT_REQUIRED_MESSAGE,
} from "@backend/lib/planejamentos/planning-approval-rules";
import type {
  ProjectCardDTO,
  ProjectTaskRowDTO,
  StageWorkloadDTO,
} from "@backend/lib/planejamentos/workspace";
import type { UpdatePlanningDefinitionBody } from "@backend/lib/planejamentos/validation";
import {
  PROJECT_COMPLEXITY_LABELS,
  PROJECT_COMPLEXITY_OPTIONS,
} from "@backend/lib/planejamentos/complexity-labels";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none";

type EditableKey = Exclude<
  keyof UpdatePlanningDefinitionBody,
  "projectConclusion"
>;

type FieldSpec = {
  key: EditableKey;
  label: string;
  kind: "text" | "complexity" | "hours" | "days" | "money" | "toggle";
};

const DEFINITION_FIELDS: FieldSpec[] = [
  { key: "problemStatement", label: "Problema", kind: "text" },
  { key: "objective", label: "Objetivo", kind: "text" },
  { key: "description", label: "Descrição", kind: "text" },
  { key: "scopeIn", label: "Escopo incluído", kind: "text" },
  { key: "scopeOut", label: "Fora do escopo", kind: "text" },
  { key: "complexity", label: "Complexidade", kind: "complexity" },
  { key: "executionStrategy", label: "Estratégia de execução", kind: "text" },
  {
    key: "initialEstimateMinutes",
    label: "Estimativa inicial (horas)",
    kind: "hours",
  },
];

const PLANNING_FIELDS: FieldSpec[] = [
  { key: "criticalPathSummary", label: "Caminho crítico", kind: "text" },
  { key: "qaPlan", label: "Plano de QA", kind: "text" },
  { key: "betaActive", label: "Beta ativo", kind: "toggle" },
  { key: "betaDays", label: "Beta — dias de monitoramento", kind: "days" },
  {
    key: "betaMonitoringFeeCents",
    label: "Beta — valor fixo de monitoramento (R$)",
    kind: "money",
  },
  { key: "warrantyDays", label: "Garantia (dias)", kind: "days" },
  {
    key: "extendedWarrantyFeeCents",
    label: "Garantia estendida (R$)",
    kind: "money",
  },
];

type Draft = Record<string, string | boolean>;

function toDraft(fields: FieldSpec[], lc: ProjectLifecycleDTO): Draft {
  const out: Draft = {};
  for (const f of fields) {
    const v = lc[f.key as keyof ProjectLifecycleDTO];
    if (f.kind === "toggle") out[f.key] = Boolean(v);
    else if (v == null) out[f.key] = "";
    else if (f.kind === "hours") out[f.key] = String(Number(v) / 60);
    else if (f.kind === "money") out[f.key] = (Number(v) / 100).toFixed(2);
    else out[f.key] = String(v);
  }
  return out;
}

function fromDraft(f: FieldSpec, raw: string | boolean): unknown {
  if (f.kind === "toggle") return Boolean(raw);
  const s = String(raw).trim();
  if (!s) return null;
  if (f.kind === "text" || f.kind === "complexity") return s;
  const n = Number(s.replace(",", "."));
  if (!Number.isFinite(n)) return undefined;
  if (f.kind === "hours") return Math.round(n * 60);
  if (f.kind === "money") return Math.round(n * 100);
  return Math.round(n);
}

/** Envia só o que mudou; o backend decide se a mudança é material. */
function LifecycleEditForm({
  projectId,
  fields,
  lifecycle,
  onDone,
}: {
  projectId: string;
  fields: FieldSpec[];
  lifecycle: ProjectLifecycleDTO;
  onDone: (msg: string | null) => void;
}) {
  const [initial] = useState(() => toDraft(fields, lifecycle));
  const [draft, setDraft] = useState<Draft>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const patch: Record<string, unknown> = {};
    for (const f of fields) {
      if (draft[f.key] === initial[f.key]) continue;
      const v = fromDraft(f, draft[f.key]);
      if (v === undefined) {
        setError(`Valor inválido em "${f.label}".`);
        return;
      }
      patch[f.key] = v;
    }
    if (Object.keys(patch).length === 0) {
      onDone(null);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/painel/planejamentos/${projectId}/planejamento`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        },
      );
      const j = await res.json().catch(() => null);
      if (!res.ok) {
        setError(j?.error || "Não foi possível salvar.");
        return;
      }
      onDone(
        j?.bumped
          ? `Salvo — revisão ${j.planningRevision}. A aprovação anterior deixou de valer.`
          : "Salvo.",
      );
    } catch {
      setError("Sem resposta do servidor.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      {fields.map((f) => (
        <div key={f.key}>
          {f.kind === "toggle" ? (
            <label className="flex items-center gap-2 text-sm text-navy-100/80">
              <input
                type="checkbox"
                className="h-4 w-4 accent-amber-500"
                checked={Boolean(draft[f.key])}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, [f.key]: e.target.checked }))
                }
              />
              {f.label}
            </label>
          ) : (
            <>
              <label
                htmlFor={`lc-${f.key}`}
                className="mb-1 block text-[11px] uppercase tracking-wider text-navy-100/40"
              >
                {f.label}
              </label>
              {f.kind === "text" ? (
                <textarea
                  id={`lc-${f.key}`}
                  rows={2}
                  className={inputCls}
                  value={String(draft[f.key])}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, [f.key]: e.target.value }))
                  }
                />
              ) : f.kind === "complexity" ? (
                <select
                  id={`lc-${f.key}`}
                  className={inputCls}
                  value={String(draft[f.key])}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, [f.key]: e.target.value }))
                  }
                >
                  <option value="" className="bg-navy-950">
                    Selecione…
                  </option>
                  {PROJECT_COMPLEXITY_OPTIONS.map((c) => (
                    <option key={c} value={c} className="bg-navy-950">
                      {PROJECT_COMPLEXITY_LABELS[c]}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={`lc-${f.key}`}
                  inputMode="decimal"
                  className={inputCls}
                  value={String(draft[f.key])}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, [f.key]: e.target.value }))
                  }
                />
              )}
            </>
          )}
        </div>
      ))}
      {error && <p className="text-xs text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={save}
          className="rounded-lg bg-emerald-500/80 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          {saving ? "Salvando…" : "Salvar"}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => onDone(null)}
          className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-navy-100/70 hover:bg-white/5"
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}

function EditToggle({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mb-3 rounded-lg border border-white/10 px-3 py-1 text-xs text-navy-100/70 hover:bg-white/5"
    >
      Editar
    </button>
  );
}

const RISK_LABEL: Record<string, string> = RISK_LEVEL_LABEL;
const DEPENDENCY_LABEL: Record<string, string> = DEPENDENCY_TYPE_LABEL;

const APPROVAL_LABEL: Record<string, string> = {
  DRAFT: "Rascunho",
  PENDING: "Aguardando cliente",
  APPROVED: "Aprovado",
  CHANGES_REQUESTED: "Ajustes solicitados",
};

function dateTimeBr(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * A história do último pedido de aprovação: enviado → visualizado pelo
 * cliente → respondido. Pedido de revisão antiga avisa que está desatualizado.
 */
function approvalTimeline(lifecycle: ProjectLifecycleDTO): string | null {
  const latest = lifecycle.planningApprovalLatest ?? null;
  if (!latest) return null;
  if (latest.internalRelease) {
    return `Liberado internamente (sem cliente) em ${dateTimeBr(latest.requestedAt)}.`;
  }
  if (latest.revision !== lifecycle.planningRevision) {
    return `Último envio ao cliente foi da rev. ${latest.revision}; o planejamento mudou depois — envie de novo.`;
  }
  const parts = [`Enviado ao cliente em ${dateTimeBr(latest.requestedAt)}`];
  parts.push(
    latest.viewedAt
      ? `visualizado em ${dateTimeBr(latest.viewedAt)}`
      : "ainda não visualizado",
  );
  if (latest.respondedAt && latest.status === "APPROVED") {
    parts.push(`aprovado em ${dateTimeBr(latest.respondedAt)}`);
  } else if (latest.respondedAt && latest.status === "CHANGES_REQUESTED") {
    parts.push(`ajustes pedidos em ${dateTimeBr(latest.respondedAt)}`);
  }
  return `${parts.join(" · ")}.`;
}

function centsBrl(cents: number | null | undefined): string {
  if (cents == null) return "—";
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function hoursFromMinutes(min: number): string {
  const h = Math.round((min / 60) * 10) / 10;
  return `${h} h`;
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-white/10 bg-white/5 p-4">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-navy-100/50">
        {title}
      </h3>
      {children}
    </section>
  );
}

function Field({ label, value }: { label: string; value: string | null }) {
  if (!value?.trim()) return null;
  return (
    <div className="mb-3 last:mb-0">
      <p className="text-[11px] uppercase tracking-wider text-navy-100/40">
        {label}
      </p>
      <p className="mt-0.5 whitespace-pre-wrap text-sm text-navy-100/80">
        {value}
      </p>
    </div>
  );
}

export function ProjetoDefinicaoPanel({
  lifecycle,
  projectId,
  isAdmin,
  onRefresh,
}: {
  lifecycle: ProjectLifecycleDTO;
  projectId: string;
  isAdmin?: boolean;
  onRefresh?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <Block title="Definição do projeto">
      {editing ? (
        <LifecycleEditForm
          projectId={projectId}
          fields={DEFINITION_FIELDS}
          lifecycle={lifecycle}
          onDone={(m) => {
            setEditing(false);
            setMsg(m);
            if (m) onRefresh?.();
          }}
        />
      ) : (
        <>
          {isAdmin && <EditToggle onClick={() => setEditing(true)} />}
          <Field label="Problema" value={lifecycle.problemStatement} />
          <Field label="Objetivo" value={lifecycle.objective} />
          <Field label="Descrição" value={lifecycle.description} />
          <Field label="Escopo incluído" value={lifecycle.scopeIn} />
          <Field label="Fora do escopo" value={lifecycle.scopeOut} />
          <Field
            label="Complexidade"
            value={
              lifecycle.complexity
                ? PROJECT_COMPLEXITY_LABELS[lifecycle.complexity]
                : null
            }
          />
          <Field
            label="Estratégia de execução"
            value={lifecycle.executionStrategy}
          />
          {lifecycle.initialEstimateMinutes != null && (
            <Field
              label="Estimativa inicial"
              value={hoursFromMinutes(lifecycle.initialEstimateMinutes)}
            />
          )}
        </>
      )}
      {msg && <p className="mt-2 text-xs text-amber-200">{msg}</p>}
    </Block>
  );
}

/**
 * As horas do planejamento são a soma das estimativas das tarefas planejadas
 * (somadas no servidor, mesma lista — ver `plannedTaskMinutes` em
 * workspace-repository). Antes o painel só mostrava o total: não dava para
 * ver de onde vinha nem montar a lista daqui, e tarefa sem estimativa contava
 * 0 sem aviso. A tarefa nova abre o MESMO formulário da aba Tarefas (quem
 * chama passa `onCreateTask`); editar a estimativa é abrir a tarefa.
 */
function PlanningTaskEstimates({
  tasks,
  stages,
  onCreateTask,
}: {
  tasks: ProjectTaskRowDTO[];
  stages: StageWorkloadDTO[];
  onCreateTask?: (stageId: string, stageLabel: string) => void;
}) {
  const defaultStage =
    stages.find((s) => s.code === "DEVELOPMENT") ?? stages[0] ?? null;
  const [stageId, setStageId] = useState(defaultStage?.id ?? "");
  const stageLabel = new Map(stages.map((s) => [s.id, s.label]));
  const withoutEstimate = tasks.filter((t) => !t.estimatedMinutes).length;
  const selected = stages.find((s) => s.id === stageId);

  return (
    <div className="mb-3 rounded-lg border border-white/10 bg-black/20 p-3">
      <p className="text-[11px] uppercase tracking-wider text-navy-100/40">
        Tarefas da estimativa
      </p>
      {tasks.length === 0 ? (
        <p className="mt-1 text-sm text-navy-100/60">
          Nenhuma tarefa planejada ainda. As horas estimadas são a soma das
          estimativas das tarefas — adicione as tarefas do projeto com o tempo
          estimado de cada uma.
        </p>
      ) : (
        <ul className="mt-1 divide-y divide-white/5 text-sm">
          {tasks.map((t) => (
            <li
              key={t.id}
              className="flex flex-wrap items-baseline justify-between gap-x-3 py-1"
            >
              <Link
                href={`/dashboard/tarefas?taskId=${t.id}`}
                className="text-navy-100/80 hover:text-white hover:underline"
              >
                {t.title}
              </Link>
              <span className="text-xs text-navy-100/50">
                {(t.projectPlanStageId &&
                  stageLabel.get(t.projectPlanStageId)) ||
                  "Sem etapa"}
                {" · "}
                {t.estimatedMinutes ? (
                  <span className="text-navy-100/80">
                    {hoursFromMinutes(t.estimatedMinutes)}
                  </span>
                ) : (
                  <span className="text-amber-300">sem estimativa</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {withoutEstimate > 0 && (
        <p role="status" className="mt-2 text-xs text-amber-200">
          {withoutEstimate === 1
            ? "1 tarefa sem estimativa não entra nas horas"
            : `${withoutEstimate} tarefas sem estimativa não entram nas horas`}{" "}
          — abra a tarefa e preencha o tempo estimado.
        </p>
      )}
      {onCreateTask && selected && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-navy-100/60">
            Etapa
            <select
              value={stageId}
              onChange={(e) => setStageId(e.target.value)}
              className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs text-white"
            >
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => onCreateTask(selected.id, selected.label)}
            className="rounded-lg bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/30"
          >
            + Adicionar tarefa
          </button>
        </div>
      )}
    </div>
  );
}

export function ProjetoPlanejamentoTecnicoPanel({
  lifecycle,
  project,
  isAdmin,
  onRefresh,
  tasks,
  stages,
  onCreateTask,
}: {
  lifecycle: ProjectLifecycleDTO;
  project: ProjectCardDTO;
  isAdmin?: boolean;
  onRefresh?: () => void;
  /** Tarefas planejadas do projeto — a base das horas estimadas. */
  tasks?: ProjectTaskRowDTO[];
  stages?: StageWorkloadDTO[];
  /** Ausente = sem botão de tarefa nova (projeto fora de andamento). */
  onCreateTask?: (stageId: string, stageLabel: string) => void;
}) {
  const [sending, setSending] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [confirmInternal, setConfirmInternal] = useState(false);
  const [editing, setEditing] = useState(false);
  const [riskTitle, setRiskTitle] = useState("");
  const [riskProbability, setRiskProbability] = useState("MEDIUM");
  const [riskImpact, setRiskImpact] = useState("MEDIUM");
  const [riskMitigation, setRiskMitigation] = useState("");
  const [depName, setDepName] = useState("");
  const [depType, setDepType] = useState("TOOL");
  const [depCritical, setDepCritical] = useState(false);
  const canEditPlanning = isAdmin && project.currentStage?.code === "PLANNING";
  const rateMissing = requiresProjectRate(lifecycle.finance);
  const clientEmailMissing = Boolean(
    project.client && lifecycle.clientEmailValid === false,
  );
  // Sem cliente o envio não existe: o botão nunca aprova sozinho. Projeto
  // interno usa a liberação separada, com confirmação.
  const clientMissing = !project.client;
  const releasedInternally =
    lifecycle.planningApprovalStatus === "APPROVED" &&
    lifecycle.planningApprovalLatest?.internalRelease === true;
  const timeline = approvalTimeline(lifecycle);

  async function sendApproval(internalRelease = false) {
    setSending(true);
    setMsg(null);
    try {
      const res = await fetch(
        `/api/painel/planejamentos/${project.id}/enviar-aprovacao-planejamento`,
        internalRelease
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ internalRelease: true }),
            }
          : { method: "POST" },
      );
      const j = await res.json().catch(() => null);
      if (!res.ok) {
        setMsg(j?.error || "Não foi possível enviar.");
        return;
      }
      setConfirmInternal(false);
      setMsg(
        internalRelease
          ? "Planejamento liberado sem cliente (projeto interno)."
          : j?.emailSent === false
            ? "Solicitação registrada, mas o e-mail não saiu. Tente enviar de novo — o novo link substitui o anterior."
            : "Planejamento enviado ao cliente para aprovação. Ele recebe o link por e-mail; um novo envio desta revisão fica liberado em 24 horas.",
      );
      onRefresh?.();
    } catch {
      setMsg("Sem resposta do servidor.");
    } finally {
      setSending(false);
    }
  }

  async function addRisk() {
    if (!riskTitle.trim()) return;
    const res = await fetch(`/api/painel/planejamentos/${project.id}/riscos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: riskTitle.trim(),
        probability: riskProbability,
        impact: riskImpact,
        ...(riskMitigation.trim() ? { mitigation: riskMitigation.trim() } : {}),
      }),
    });
    if (res.ok) {
      setRiskTitle("");
      setRiskMitigation("");
      onRefresh?.();
    }
  }

  async function addDep() {
    if (!depName.trim()) return;
    const res = await fetch(
      `/api/painel/planejamentos/${project.id}/dependencias`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: depName.trim(),
          type: depType,
          critical: depCritical,
        }),
      },
    );
    if (res.ok) {
      setDepName("");
      setDepCritical(false);
      onRefresh?.();
    }
  }

  async function removeRisk(id: string) {
    await fetch(`/api/painel/planejamentos/${project.id}/riscos/${id}`, {
      method: "DELETE",
    });
    onRefresh?.();
  }

  async function removeDep(id: string) {
    await fetch(`/api/painel/planejamentos/${project.id}/dependencias/${id}`, {
      method: "DELETE",
    });
    onRefresh?.();
  }

  return (
    <div className="space-y-4">
      <Block title="Planejamento técnico">
        {editing ? (
          <div className="mb-3">
            <LifecycleEditForm
              projectId={project.id}
              fields={PLANNING_FIELDS}
              lifecycle={lifecycle}
              onDone={(m) => {
                setEditing(false);
                setMsg(m);
                if (m) onRefresh?.();
              }}
            />
          </div>
        ) : (
          canEditPlanning && <EditToggle onClick={() => setEditing(true)} />
        )}
        <Field
          label="Horas estimadas de execução"
          value={hoursFromMinutes(lifecycle.plannedTaskMinutes)}
        />
        {tasks && stages && (
          <PlanningTaskEstimates
            tasks={tasks}
            stages={stages}
            onCreateTask={onCreateTask}
          />
        )}
        <Field label="Caminho crítico" value={lifecycle.criticalPathSummary} />
        <Field label="Plano de QA" value={lifecycle.qaPlan} />
        <Field
          label="Cronograma"
          value={[
            `${new Date(`${project.startDate}T12:00:00`).toLocaleDateString("pt-BR")} → ${new Date(`${project.endDate}T12:00:00`).toLocaleDateString("pt-BR")}`,
            lifecycle.betaActive
              ? `Beta: ${lifecycle.betaDays ?? "—"} dias de monitoramento`
              : "Beta: inativo",
            `Garantia: ${lifecycle.warrantyDays ?? 30} dias após o Beta`,
          ].join("\n")}
        />
        <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          <p className="text-navy-100/70">
            Beta:{" "}
            {lifecycle.betaActive
              ? `${lifecycle.betaDays ?? "—"} dias`
              : "inativo"}
            {lifecycle.betaMonitoringFeeCents
              ? ` · ${centsBrl(lifecycle.betaMonitoringFeeCents)}`
              : ""}
          </p>
          <p className="text-navy-100/70">
            Garantia: {lifecycle.warrantyDays ?? 30} dias
            {lifecycle.extendedWarrantyFeeCents
              ? ` · estendida ${centsBrl(lifecycle.extendedWarrantyFeeCents)}`
              : ""}
          </p>
        </div>
        <div className="mt-3 rounded-lg border border-white/10 bg-black/20 p-3 text-sm">
          <p className="text-[11px] uppercase tracking-wider text-navy-100/40">
            Resumo financeiro estimado
          </p>
          <ul className="mt-1 space-y-0.5 text-navy-100/80">
            {planningEstimateRows(lifecycle.finance).map((r) => (
              <li
                key={r.label}
                className={r.total ? "pt-1 font-semibold text-white" : ""}
              >
                {r.label}: {r.value}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-navy-100/40">
            {PLANNING_ESTIMATE_NOTICE} Dias de Beta/Garantia não entram como
            horas. O valor enviado ao cliente fica congelado na revisão.
          </p>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <span className="text-navy-100/60">
            Aprovação do planejamento:{" "}
            <strong className="text-white">
              {APPROVAL_LABEL[lifecycle.planningApprovalStatus] ??
                lifecycle.planningApprovalStatus}
            </strong>{" "}
            · rev. {lifecycle.planningRevision}
          </span>
          {isAdmin && project.currentStage?.code === "PLANNING" && (
            <button
              type="button"
              disabled={
                sending || rateMissing || clientEmailMissing || clientMissing
              }
              onClick={() => sendApproval()}
              className="rounded-lg bg-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-100 hover:bg-sky-500/30 disabled:opacity-50"
            >
              {sending ? "Enviando…" : "Enviar planejamento para aprovação"}
            </button>
          )}
        </div>
        {timeline && (
          <p className="mt-1 text-xs text-navy-100/60">{timeline}</p>
        )}
        {clientMissing && (
          <div
            role="alert"
            className="mt-3 rounded-lg border border-amber-400/40 bg-amber-500/10 p-3 text-xs text-amber-100"
          >
            <p>{PLANNING_CLIENT_REQUIRED_MESSAGE}</p>
            <p className="mt-1 text-amber-100/80">
              O cliente é escolhido no campo &ldquo;Cliente&rdquo;, no topo do
              projeto.
            </p>
            {isAdmin &&
              project.currentStage?.code === "PLANNING" &&
              !releasedInternally &&
              (confirmInternal ? (
                <div className="mt-2 rounded-md border border-amber-300/40 bg-black/20 p-2">
                  <p>
                    Liberar o planejamento sem aprovação de cliente? Use só para
                    projeto interno: o Desenvolvimento fica liberado.
                  </p>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmInternal(false)}
                      disabled={sending}
                      className="rounded-md border border-white/20 px-2.5 py-1 font-medium text-white hover:bg-white/10 disabled:opacity-50"
                    >
                      Voltar
                    </button>
                    <button
                      type="button"
                      onClick={() => sendApproval(true)}
                      disabled={sending || rateMissing}
                      className="rounded-md bg-amber-500/80 px-2.5 py-1 font-semibold text-navy-950 hover:bg-amber-400 disabled:opacity-50"
                    >
                      Confirmar liberação
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmInternal(true)}
                  className="mt-2 rounded-md border border-amber-300/40 px-2.5 py-1 font-medium text-amber-100 hover:bg-amber-500/20"
                >
                  Liberar sem cliente (projeto interno)
                </button>
              ))}
          </div>
        )}
        {rateMissing && (
          <div
            role="alert"
            className="mt-3 rounded-lg border border-amber-400/40 bg-amber-500/10 p-3 text-xs text-amber-100"
          >
            <p>{PROJECT_RATE_REQUIRED_MESSAGE}</p>
            <Link
              href="/dashboard/configuracoes"
              className="mt-1 inline-block font-semibold underline"
            >
              Configurações → Precificação → Chamados e Projetos
            </Link>
          </div>
        )}
        {clientEmailMissing && project.client && (
          <div
            role="alert"
            className="mt-3 rounded-lg border border-amber-400/40 bg-amber-500/10 p-3 text-xs text-amber-100"
          >
            <p>{PLANNING_CLIENT_EMAIL_REQUIRED_MESSAGE}</p>
            <Link
              href={`/dashboard/clientes/${project.client.id}`}
              className="mt-1 inline-block font-semibold underline"
            >
              Abrir cadastro de {project.client.companyName}
            </Link>
          </div>
        )}
        {msg && <p className="mt-2 text-xs text-amber-200">{msg}</p>}
      </Block>

      <Block title="Matriz de riscos">
        {lifecycle.risks.length === 0 ? (
          <p className="text-sm text-navy-100/50">Nenhum risco cadastrado.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider text-navy-100/40">
                  <th className="py-1 pr-2">Risco</th>
                  <th className="py-1 pr-2">Prob.</th>
                  <th className="py-1 pr-2">Impacto</th>
                  <th className="py-1 pr-2">Mitigação</th>
                  <th className="py-1 pr-2">Plano B</th>
                  {isAdmin && <th className="py-1" />}
                </tr>
              </thead>
              <tbody>
                {lifecycle.risks.map((r) => (
                  <tr key={r.id} className="border-t border-white/5">
                    <td className="py-2 pr-2 text-navy-100/90">{r.title}</td>
                    <td className="py-2 pr-2">
                      {RISK_LABEL[r.probability] ?? r.probability}
                    </td>
                    <td className="py-2 pr-2">
                      {RISK_LABEL[r.impact] ?? r.impact}
                    </td>
                    <td className="py-2 pr-2 text-navy-100/70">
                      {r.mitigation ?? "—"}
                    </td>
                    <td className="py-2 pr-2 text-navy-100/70">
                      {r.contingencyPlan ?? "—"}
                    </td>
                    {isAdmin && (
                      <td className="py-2">
                        <button
                          type="button"
                          className="text-xs text-red-300/80 hover:text-red-200"
                          onClick={() => removeRisk(r.id)}
                        >
                          Remover
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {isAdmin && (
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              value={riskTitle}
              onChange={(e) => setRiskTitle(e.target.value)}
              placeholder="Novo risco"
              className="min-w-[180px] flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm text-white"
            />
            <select
              aria-label="Probabilidade"
              value={riskProbability}
              onChange={(e) => setRiskProbability(e.target.value)}
              className="rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-sm text-white"
            >
              {Object.entries(RISK_LABEL).map(([k, l]) => (
                <option key={k} value={k} className="bg-navy-950">
                  Prob. {l}
                </option>
              ))}
            </select>
            <select
              aria-label="Impacto"
              value={riskImpact}
              onChange={(e) => setRiskImpact(e.target.value)}
              className="rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-sm text-white"
            >
              {Object.entries(RISK_LABEL).map(([k, l]) => (
                <option key={k} value={k} className="bg-navy-950">
                  Impacto {l}
                </option>
              ))}
            </select>
            <input
              value={riskMitigation}
              onChange={(e) => setRiskMitigation(e.target.value)}
              placeholder="Mitigação (opcional)"
              className="min-w-[180px] flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm text-white"
            />
            <button
              type="button"
              onClick={addRisk}
              className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/15"
            >
              Adicionar
            </button>
          </div>
        )}
      </Block>

      <Block title="Dependências e ferramentas">
        {lifecycle.dependencies.length === 0 ? (
          <p className="text-sm text-navy-100/50">Nenhuma dependência.</p>
        ) : (
          <ul className="space-y-2">
            {lifecycle.dependencies.map((d) => (
              <li
                key={d.id}
                className="flex items-start justify-between gap-3 text-sm"
              >
                <div>
                  <span className="font-medium text-white">{d.name}</span>
                  <span className="ml-2 text-[11px] text-navy-100/40">
                    {DEPENDENCY_LABEL[d.type] ?? d.type}
                    {d.critical ? " · crítica" : ""}
                  </span>
                  {d.description && (
                    <p className="text-navy-100/60">{d.description}</p>
                  )}
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    className="shrink-0 text-xs text-red-300/80 hover:text-red-200"
                    onClick={() => removeDep(d.id)}
                  >
                    Remover
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {isAdmin && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              value={depName}
              onChange={(e) => setDepName(e.target.value)}
              placeholder="Ferramenta / acesso / serviço"
              className="min-w-[180px] flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm text-white"
            />
            <select
              aria-label="Tipo de dependência"
              value={depType}
              onChange={(e) => setDepType(e.target.value)}
              className="rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-sm text-white"
            >
              {Object.entries(DEPENDENCY_LABEL).map(([k, l]) => (
                <option key={k} value={k} className="bg-navy-950">
                  {l}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-xs text-navy-100/70">
              <input
                type="checkbox"
                className="h-4 w-4 accent-amber-500"
                checked={depCritical}
                onChange={(e) => setDepCritical(e.target.checked)}
              />
              Crítica
            </label>
            <button
              type="button"
              onClick={addDep}
              className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/15"
            >
              Adicionar
            </button>
          </div>
        )}
      </Block>
    </div>
  );
}

export function ProjetoBetaLifecyclePanel({
  lifecycle,
}: {
  lifecycle: ProjectLifecycleDTO;
}) {
  return (
    <Block title="Beta — monitoramento">
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-navy-100/40">Ativo</dt>
          <dd>{lifecycle.betaActive ? "Sim" : "Não"}</dd>
        </div>
        <div>
          <dt className="text-navy-100/40">Duração</dt>
          <dd>
            {lifecycle.betaDays != null ? `${lifecycle.betaDays} dias` : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-navy-100/40">Fim previsto</dt>
          <dd>
            {lifecycle.betaEndsAt
              ? new Date(lifecycle.betaEndsAt).toLocaleDateString("pt-BR")
              : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-navy-100/40">Fee de monitoramento</dt>
          <dd>{centsBrl(lifecycle.betaMonitoringFeeCents)}</dd>
        </div>
      </dl>
      <p className="mt-2 text-[11px] text-navy-100/40">
        Beta é período de monitoramento — não soma horas de execução.
      </p>
    </Block>
  );
}

export function ProjetoGarantiaLifecyclePanel({
  lifecycle,
}: {
  lifecycle: ProjectLifecycleDTO;
}) {
  return (
    <Block title="Garantia">
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-navy-100/40">Dias</dt>
          <dd>{lifecycle.warrantyDays ?? 30}</dd>
        </div>
        <div>
          <dt className="text-navy-100/40">Fee estendida</dt>
          <dd>{centsBrl(lifecycle.extendedWarrantyFeeCents)}</dd>
        </div>
      </dl>
      <p className="mt-2 text-[11px] text-navy-100/40">
        Em produção. Cobre falha de funcionamento nas condições aprovadas — não
        é desenvolvimento contínuo gratuito.
      </p>
    </Block>
  );
}

export function ProjetoConclusaoPanel({
  lifecycle,
}: {
  lifecycle: ProjectLifecycleDTO;
}) {
  if (!lifecycle.projectConclusion?.trim()) {
    return (
      <Block title="Conclusão do projeto">
        <p className="text-sm text-navy-100/50">
          Ainda sem resumo de encerramento.
        </p>
      </Block>
    );
  }
  return (
    <Block title="Conclusão do projeto">
      <p className="whitespace-pre-wrap text-sm text-navy-100/80">
        {lifecycle.projectConclusion}
      </p>
    </Block>
  );
}
