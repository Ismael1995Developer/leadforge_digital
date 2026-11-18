"use client";

/**
 * Gráficos de relatório carregados sob demanda (Feature-045.7): o `recharts`
 * sai do JavaScript inicial das telas de relatório e do Monitoramento. Mesmas
 * props dos gráficos de `ReportCharts`; enquanto o módulo chega, o espaço do
 * gráfico fica reservado com a MESMA altura (regras de `chart-format`).
 */

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";
import type {
  ReportBarChart as BarChartType,
  ReportEvolutionChart as EvolutionChartType,
} from "./ReportCharts";
import {
  barChartHeight,
  EVOLUTION_CHART_HEIGHT,
  hasBarData,
  hasEvolutionData,
} from "./chart-format";

const Bar = dynamic(
  () => import("./ReportCharts").then((m) => m.ReportBarChart),
  { ssr: false, loading: () => null },
);
const Evolution = dynamic(
  () => import("./ReportCharts").then((m) => m.ReportEvolutionChart),
  { ssr: false, loading: () => null },
);

export function ReportBarChart(props: ComponentProps<typeof BarChartType>) {
  const reserve = hasBarData(props.rows)
    ? barChartHeight(props.rows.length, props.series.length)
    : undefined;
  return (
    <div style={reserve ? { minHeight: reserve } : undefined}>
      <Bar {...props} />
    </div>
  );
}

export function ReportEvolutionChart(
  props: ComponentProps<typeof EvolutionChartType>,
) {
  const reserve = hasEvolutionData(props.points)
    ? EVOLUTION_CHART_HEIGHT
    : undefined;
  return (
    <div style={reserve ? { minHeight: reserve } : undefined}>
      <Evolution {...props} />
    </div>
  );
}
