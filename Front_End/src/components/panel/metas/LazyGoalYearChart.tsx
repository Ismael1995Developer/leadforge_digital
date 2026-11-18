"use client";

/**
 * Gráfico anual de metas sob demanda (Feature-045.7): o `recharts` sai do
 * JavaScript inicial de Configurações › Metas e da visão consolidada. Enquanto
 * carrega, reserva a altura do cartão do gráfico.
 */

import dynamic from "next/dynamic";
import { Skeleton } from "@frontend/components/ui/Skeleton";

export const GoalYearChart = dynamic(
  () => import("./GoalYearChart").then((m) => m.GoalYearChart),
  {
    ssr: false,
    loading: () => (
      <Skeleton
        className="h-80 w-full rounded-2xl bg-white/5"
        aria-label="Carregando gráfico"
      />
    ),
  },
);
