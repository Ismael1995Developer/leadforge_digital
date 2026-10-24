"use client";

/**
 * Painéis de Beta, horas complementares e garantia (MyFamily C2).
 *
 * Exibem o que o backend do C1 já decidiu: reserva = estimativa da etapa
 * BETA, consumo = horas REAIS dos bugs vinculados no Beta, garantia =
 * conclusão do Beta + dias congelados. O aviso de horas complementares é só
 * aviso — a aprovação dessas horas é a Fase D, e nada aqui cobra ou libera.
 */

import { AlertTriangle, ShieldCheck, ShieldOff, Wrench } from "lucide-react";
import type {
  ComplementaryHoursView,
  ProjectCardDTO,
  ProjectOccurrenceHoursDTO,
} from "@backend/lib/planejamentos/workspace";
import { fmtDuration } from "@backend/lib/tarefas/time";
import { formatMinutes } from "@backend/lib/tickets/triage";
import { fmtInstantDate } from "./labels";

function Linha({
  label,
  value,
  tone = "text-white",
}: {
  label: string;
  value: string;
  tone?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <dt className="text-navy-100/50">{label}</dt>
      <dd className={`text-right font-semibold ${tone}`}>{value}</dd>
    </div>
  );
}

export function BetaPanel({ project }: { project: ProjectCardDTO }) {
  const r = project.betaReserve;
  return (
    <section
      aria-label="Beta / Homologação"
      className="rounded-xl border border-sky-400/20 bg-sky-400/5 p-4"
    >
      <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-200">
        <Wrench className="h-4 w-4" aria-hidden />
        Beta / Homologação
      </h3>
      <dl className="grid gap-x-8 gap-y-1.5 sm:grid-cols-2">
        <Linha
          label="Reserva aprovada"
          value={formatMinutes(r.reserveMinutes)}
        />
        <Linha label="Bugs" value={String(project.tickets.betaBugs)} />
        <Linha label="Consumido" value={formatMinutes(r.usedMinutes)} />
        <Linha
          label="Melhorias"
          value={String(project.tickets.betaImprovements)}
        />
        <Linha
          label="Restante"
          value={r.exhausted ? "Esgotada" : formatMinutes(r.remainingMinutes)}
          tone={r.exhausted ? "text-amber-200" : "text-emerald-200"}
        />
        {r.overflowMinutes > 0 && (
          <Linha
            label="Acima da reserva"
            value={formatMinutes(r.overflowMinutes)}
            tone="text-amber-200"
          />
        )}
      </dl>
      <p className="mt-3 text-[11px] text-navy-100/40">
        Só bugs vinculados no Beta consomem a reserva, com as horas realmente
        executadas. Melhorias são faturáveis e ficam fora dela.
      </p>
    </section>
  );
}

export function HorasComplementaresAlert({
  view,
}: {
  view: ComplementaryHoursView;
}) {
  if (!view.required) return null;
  return (
    <section
      role="alert"
      className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-4"
    >
      <p className="flex items-center gap-2 text-sm font-semibold text-amber-100">
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
        Horas complementares necessárias
      </p>
      <dl className="mt-3 grid gap-x-8 gap-y-1.5 sm:grid-cols-3">
        <Linha
          label="Reserva restante"
          value={formatMinutes(view.reserveRemainingMinutes)}
        />
        <Linha
          label="Estimativa adicional"
          value={formatMinutes(view.additionalEstimateMinutes)}
        />
        <Linha
          label="Excedente"
          value={formatMinutes(view.excessMinutes)}
          tone="text-amber-200"
        />
      </dl>
      <p className="mt-3 text-xs text-amber-100/80">
        Solicitação de horas complementares será necessária.
      </p>
    </section>
  );
}

export function GarantiaPanel({
  project,
  occurrenceHours,
}: {
  project: ProjectCardDTO;
  occurrenceHours: ProjectOccurrenceHoursDTO;
}) {
  const w = project.warranty;

  if (w.status === "NOT_STARTED") {
    return (
      <section
        aria-label="Garantia"
        className="rounded-xl border border-dashed border-white/10 p-4"
      >
        <h3 className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-navy-100/50">
          <ShieldCheck className="h-4 w-4" aria-hidden />
          Garantia
        </h3>
        <p className="text-sm text-navy-100/50">
          A garantia ainda não iniciou.
        </p>
      </section>
    );
  }

  const ativa = w.status === "ACTIVE";
  const tickets =
    project.tickets.warrantyBugs + project.tickets.warrantyImprovements;

  return (
    <section
      aria-label="Garantia"
      className={`rounded-xl border p-4 ${
        ativa
          ? "border-emerald-400/20 bg-emerald-400/5"
          : "border-white/10 bg-white/5"
      }`}
    >
      <h3
        className={`mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider ${
          ativa ? "text-emerald-200" : "text-navy-100/60"
        }`}
      >
        {ativa ? (
          <ShieldCheck className="h-4 w-4" aria-hidden />
        ) : (
          <ShieldOff className="h-4 w-4" aria-hidden />
        )}
        Garantia
      </h3>
      {!ativa && (
        <p className="mb-3 text-sm font-medium text-navy-100/80">
          Garantia encerrada.
        </p>
      )}
      <dl className="grid gap-x-8 gap-y-1.5 sm:grid-cols-2">
        <Linha label="Início" value={fmtInstantDate(w.startAt)} />
        <Linha label="Status" value={ativa ? "Ativa" : "Encerrada"} />
        <Linha label="Fim" value={fmtInstantDate(w.endAt)} />
        <Linha
          label="Restam"
          value={
            ativa
              ? `${w.daysRemaining} ${w.daysRemaining === 1 ? "dia" : "dias"}`
              : "0 dias"
          }
        />
        <Linha
          label="Tickets"
          value={`${tickets} (${project.tickets.warrantyBugs} bugs)`}
        />
        <Linha
          label="Horas"
          value={fmtDuration(occurrenceHours.warrantyTicketSeconds)}
        />
      </dl>
    </section>
  );
}
