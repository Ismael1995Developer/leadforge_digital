import type { ReactNode } from "react";
import type { ProjectPlanStageCode } from "@prisma/client";
import {
  planningInvestmentRows,
  PLANNING_ESTIMATE_NOTICE,
} from "@backend/lib/planejamentos/planning-finance";
import {
  PLANNING_APPROVAL_INTRO,
  PLANNING_APPROVAL_SECTIONS as SECTIONS,
  projectStageSteps,
  STAGE_STEP_TEXT,
  textToLines,
  type PlanningApprovalDocument,
} from "@backend/lib/planejamentos/planning-approval-document";

/**
 * Planejamento congelado da revisão — mesmas seções, rótulos e ordem do
 * e-mail `project.planning_approval_requested`. Só exibe; nunca recalcula.
 */

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="mb-3 border-b border-slate-200 pb-1.5 text-xs font-bold uppercase tracking-wider text-[#0B1F66]">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Card({
  children,
  highlight,
}: {
  children: ReactNode;
  highlight?: boolean;
}) {
  return (
    <div
      className={`mb-3 rounded-xl p-4 text-sm leading-relaxed text-slate-800 ${
        highlight
          ? "border-2 border-[#F2531B] bg-[#fff7f3]"
          : "border border-slate-200 bg-slate-50"
      }`}
    >
      {children}
    </div>
  );
}

function RichText({ text }: { text: string }) {
  const lines = textToLines(text);
  if (lines.length <= 1) return <p>{lines[0] ?? text}</p>;
  return (
    <ul className="list-disc space-y-1 pl-5">
      {lines.map((l, i) => (
        <li key={i}>{l}</li>
      ))}
    </ul>
  );
}

function Labeled({ label, text }: { label: string; text: string | null }) {
  if (!text) return null;
  return (
    <div className="mb-4">
      <p className="mb-1 text-xs font-bold text-slate-600">{label}</p>
      <div className="text-sm leading-relaxed text-slate-800">
        <RichText text={text} />
      </div>
    </div>
  );
}

function Badge({ children }: { children: ReactNode }) {
  return (
    <span className="ml-1 inline-block rounded bg-orange-100 px-1.5 py-0.5 text-[11px] font-bold text-orange-900">
      {children}
    </span>
  );
}

export function ProjectStagesSection({
  current,
}: {
  current: ProjectPlanStageCode;
}) {
  return (
    <Section title={SECTIONS.stages}>
      <Card>
        <ol className="space-y-1">
          {projectStageSteps(current).map((s) => (
            <li
              key={s.label}
              className={`flex items-center gap-2 ${
                s.state === "next"
                  ? "text-slate-500"
                  : s.state === "current"
                    ? "font-bold text-slate-900"
                    : "text-slate-900"
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-5 text-center ${
                  s.state === "current"
                    ? "text-[#F2531B]"
                    : s.state === "done"
                      ? "text-[#0B1F66]"
                      : "text-slate-400"
                }`}
              >
                {s.state === "done" ? "✓" : s.state === "current" ? "●" : "○"}
              </span>
              {s.label}
              {STAGE_STEP_TEXT[s.state] && (
                <span className="text-xs font-normal text-slate-500">
                  ({STAGE_STEP_TEXT[s.state]})
                </span>
              )}
            </li>
          ))}
        </ol>
      </Card>
    </Section>
  );
}

export function PlanningApprovalView({
  document: doc,
}: {
  document: PlanningApprovalDocument;
}) {
  const d = doc.definition;
  const hasDefinition = Object.values(d).some(Boolean);
  return (
    <>
      <p className="text-xs uppercase tracking-wider text-slate-500">Projeto</p>
      <p className="mt-1 text-2xl font-bold leading-tight text-[#0B1F66]">
        {doc.projectName}
      </p>
      <p className="mt-3 text-sm leading-relaxed text-slate-700">
        {PLANNING_APPROVAL_INTRO}
      </p>

      <ProjectStagesSection current="PLANNING" />

      {hasDefinition && (
        <Section title={SECTIONS.definition}>
          <Labeled label="Problema" text={d.problemStatement} />
          <Labeled label="Objetivo" text={d.objective} />
          <Labeled label="Descrição" text={d.description} />
          {d.scopeIn && (
            <Card>
              <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-green-800">
                Escopo incluído
              </p>
              <RichText text={d.scopeIn} />
            </Card>
          )}
          {d.scopeOut && (
            <Card>
              <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-red-800">
                Fora do escopo
              </p>
              <RichText text={d.scopeOut} />
            </Card>
          )}
          <Labeled label="Estratégia de execução" text={d.executionStrategy} />
          <Labeled label="Complexidade" text={d.complexity} />
        </Section>
      )}

      <Section title={SECTIONS.schedule}>
        <dl className="divide-y divide-slate-200 rounded-lg bg-slate-50 text-sm">
          {doc.schedule.map((r) => (
            <div
              key={r.label}
              className="flex justify-between gap-4 px-3 py-2.5"
            >
              <dt className="font-bold text-slate-600">{r.label}</dt>
              <dd className="text-right text-slate-900">{r.value}</dd>
            </div>
          ))}
        </dl>
      </Section>

      {doc.estimate && (
        <Section title={SECTIONS.investment}>
          <Card highlight>
            <dl>
              {planningInvestmentRows(doc.estimate).map((r) =>
                r.total ? (
                  <div
                    key={r.label}
                    className="mt-2 flex items-baseline justify-between gap-4 border-t-2 border-orange-200 pt-3"
                  >
                    <dt className="text-xs font-bold uppercase tracking-wide text-[#0B1F66]">
                      {r.label}
                    </dt>
                    <dd className="whitespace-nowrap text-2xl font-bold text-[#0B1F66]">
                      {r.value}
                    </dd>
                  </div>
                ) : (
                  <div
                    key={r.label}
                    className="flex justify-between gap-4 py-1.5"
                  >
                    <dt className="text-slate-700">
                      {r.label}
                      {r.detail && (
                        <span className="block text-xs text-slate-500">
                          {r.detail}
                        </span>
                      )}
                    </dt>
                    <dd className="whitespace-nowrap font-bold text-slate-900">
                      {r.value}
                    </dd>
                  </div>
                ),
              )}
            </dl>
            <p className="mt-3 text-xs text-slate-500">
              {PLANNING_ESTIMATE_NOTICE} Dias de Beta e de garantia não contam
              como horas.
            </p>
          </Card>
        </Section>
      )}

      {doc.tasks.length > 0 && (
        <Section title={SECTIONS.tasks}>
          <Card>
            <ul className="divide-y divide-slate-200">
              {doc.tasks.map((t, i) => (
                <li key={i} className="flex justify-between gap-4 py-2">
                  <span className="text-slate-900">
                    {t.title}
                    {t.critical && <Badge>Caminho crítico</Badge>}
                  </span>
                  <span className="whitespace-nowrap text-slate-700">
                    {t.estimate ?? "—"}
                  </span>
                </li>
              ))}
            </ul>
            {doc.hiddenTasks > 0 && (
              <p className="mt-2 text-xs text-slate-500">
                + {doc.hiddenTasks} atividade(s) no planejamento completo.
              </p>
            )}
          </Card>
        </Section>
      )}

      {doc.risks.length > 0 && (
        <Section title={SECTIONS.risks}>
          {doc.risks.map((r, i) => (
            <Card key={i}>
              <p className="mb-1.5 font-bold text-slate-900">{r.title}</p>
              <p className="mb-1.5 text-[13px] text-slate-700">
                Probabilidade: <strong>{r.probability}</strong> · Impacto:{" "}
                <strong>{r.impact}</strong>
              </p>
              {r.mitigation && (
                <p className="mb-1 text-[13px] text-slate-700">
                  <strong>Mitigação:</strong> {r.mitigation}
                </p>
              )}
              {r.contingencyPlan && (
                <p className="text-[13px] text-slate-700">
                  <strong>Plano B:</strong> {r.contingencyPlan}
                </p>
              )}
            </Card>
          ))}
        </Section>
      )}

      {doc.dependencies.length > 0 && (
        <Section title={SECTIONS.dependencies}>
          <Card>
            <ul className="list-disc space-y-1.5 pl-5">
              {doc.dependencies.map((dep, i) => (
                <li key={i}>
                  <strong>{dep.name}</strong>{" "}
                  <span className="text-slate-500">— {dep.type}</span>
                  {dep.critical && <Badge>Crítica</Badge>}
                </li>
              ))}
            </ul>
          </Card>
        </Section>
      )}

      {doc.qaPlan && (
        <Section title={SECTIONS.qa}>
          <Card>
            <RichText text={doc.qaPlan} />
          </Card>
        </Section>
      )}
    </>
  );
}
