"use client";

import { monthLabel } from "@backend/lib/campanhas/constants";
import { NETWORK_LABELS } from "@backend/lib/calendario-editorial/types";
import type {
  DatasSazonaisAnswers,
  EstrategiaAnswers,
  PeriodoContratoAnswers,
  PilaresAnswers,
  PreferenciasAnswers,
} from "@backend/lib/planejamento-editorial/types";

interface Step6Props {
  periodo: Partial<PeriodoContratoAnswers>;
  estrategia: Partial<EstrategiaAnswers>;
  pilares: Partial<PilaresAnswers>;
  datasSazonais: Partial<DatasSazonaisAnswers>;
  preferencias: Partial<PreferenciasAnswers>;
}

function Row({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <div className="flex justify-between gap-4 py-1 text-sm">
      <span className="text-navy-100/50">{label}</span>
      <span className="text-right text-white">{value}</span>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-emerald-300">
        {title}
      </p>
      {children}
    </div>
  );
}

export function Step6Revisao({
  periodo,
  estrategia,
  pilares,
  datasSazonais,
  preferencias,
}: Step6Props) {
  const activeSeasonal = (datasSazonais.selections ?? []).filter(
    (s) => s.action !== "nao_usar",
  );

  return (
    <div className="space-y-4">
      <Section title="Período e quantidades">
        <Row
          label="Período"
          value={
            periodo.month && periodo.year
              ? `${monthLabel(periodo.month)} de ${periodo.year}`
              : ""
          }
        />
        <Row
          label="Canais"
          value={(periodo.channels ?? [])
            .map((c) => NETWORK_LABELS[c] ?? c)
            .join(", ")}
        />
        <Row
          label="Quantidades"
          value={
            periodo.quotas
              ? `${periodo.quotas.posts} posts, ${periodo.quotas.carousels} carrosséis, ${periodo.quotas.reels} reels, ${periodo.quotas.stories} stories`
              : ""
          }
        />
      </Section>

      <Section title="Estratégia">
        <Row
          label="Objetivo principal"
          value={estrategia.primaryObjective ?? ""}
        />
        <Row
          label="Objetivos"
          value={(estrategia.objectives ?? []).join(", ")}
        />
        <Row label="Público-alvo" value={estrategia.targetAudience ?? ""} />
        <Row
          label="Produto prioritário"
          value={estrategia.priorityProduct ?? ""}
        />
        <Row
          label="Redes-alvo"
          value={(estrategia.targetNetworks ?? [])
            .map((c) => NETWORK_LABELS[c] ?? c)
            .join(", ")}
        />
      </Section>

      <Section title="Pilares">
        {(pilares.distribution ?? []).map((d) => (
          <Row key={d.pillar} label={d.pillar} value={`${d.percentage}%`} />
        ))}
      </Section>

      <Section title="Datas sazonais selecionadas">
        {activeSeasonal.length === 0 ? (
          <p className="text-sm text-navy-100/40">
            Nenhuma data sazonal será usada.
          </p>
        ) : (
          activeSeasonal.map((s) => (
            <Row key={s.id} label={s.nome} value={s.action} />
          ))
        )}
        <Row
          label="Conta na quota"
          value={
            datasSazonais.countsTowardQuota === false ? "Não (extra)" : "Sim"
          }
        />
      </Section>

      <Section title="Preferências de calendário">
        <Row
          label="Dias preferidos"
          value={
            (preferencias.preferredWeekdays ?? []).length
              ? `${preferencias.preferredWeekdays?.length} dia(s)`
              : ""
          }
        />
        <Row
          label="Horários"
          value={(preferencias.preferredTimes ?? []).join(", ")}
        />
        <Row
          label="Distribuição uniforme"
          value={preferencias.evenDistribution === false ? "Não" : "Sim"}
        />
      </Section>
    </div>
  );
}
