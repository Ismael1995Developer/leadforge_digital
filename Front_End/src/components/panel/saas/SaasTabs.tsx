"use client";

import { Building2 } from "lucide-react";
import { TabBar } from "@frontend/components/ui/TabBar";

/**
 * Abas da Gestão SaaS. Uma aba só entra aqui quando a tela dela é entregue
 * (sem "em breve"). Ordem do plano da Feature-019: Visão geral, Organizações,
 * Planos, Comunicação, Suporte.
 */
const ABAS = [
  {
    href: "/dashboard/saas/organizacoes",
    label: "Organizações",
    icon: Building2,
  },
];

export function SaasTabs() {
  return <TabBar items={ABAS} ariaLabel="Seções da Gestão SaaS" />;
}
