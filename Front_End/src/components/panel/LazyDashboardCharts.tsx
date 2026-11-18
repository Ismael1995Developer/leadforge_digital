"use client";

/**
 * Gráficos do Dashboard sob demanda — o `recharts` fica fora do JavaScript
 * inicial. Compartilhado pelo Dashboard e pelo painel de KPIs do CRM
 * (Feature-045.7; antes só o Dashboard separava, e o CRM importava direto).
 */

import dynamic from "next/dynamic";
import { Skeleton } from "@frontend/components/ui/Skeleton";

/** Mesmo formato dos gráficos: serve ao import sob demanda e à busca das métricas. */
export function ChartsSkeleton() {
  return (
    <div
      className="grid grid-cols-1 gap-4 lg:grid-cols-3"
      aria-busy="true"
      aria-label="Carregando gráficos"
    >
      {[0, 1, 2].map((item) => (
        <Skeleton key={item} className="h-[18.5rem] rounded-2xl bg-white/5" />
      ))}
    </div>
  );
}

const DashboardCharts = dynamic(() => import("./DashboardCharts"), {
  ssr: false,
  loading: ChartsSkeleton,
});

export default DashboardCharts;
