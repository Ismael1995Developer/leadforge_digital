"use client";

import { useEffect, useState } from "react";
import type { GoalsOverview } from "@backend/lib/goals/overview";

export interface GoalsOverviewResponse extends GoalsOverview {
  /** Dono/Master: pode ver o atalho "Definir metas". */
  canManage: boolean;
}

/**
 * Metas do mês, numa requisição só para o Dashboard inteiro. `null` enquanto
 * carrega ou se falhar: a seção de metas é complementar e nunca bloqueia a
 * tela com erro.
 */
export function useGoalsOverview(): GoalsOverviewResponse | null {
  const [data, setData] = useState<GoalsOverviewResponse | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/painel/metas/progresso")
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (alive) setData(json);
      })
      .catch(() => {
        if (alive) setData(null);
      });
    return () => {
      alive = false;
    };
  }, []);
  return data;
}
