"use client";

import { Building2, LayoutGrid, LifeBuoy, Megaphone, Tags } from "lucide-react";
import { TabBar } from "@frontend/components/ui/TabBar";

/**
 * Abas da Gestão SaaS. Uma aba só entra aqui quando a tela dela é entregue
 * (sem "em breve"). Ordem do plano da Feature-019: Visão geral, Organizações,
 * Planos, Comunicação, Suporte.
 */
const ABAS = [
  {
    href: "/dashboard/saas/visao-geral",
    label: "Visão geral",
    icon: LayoutGrid,
  },
  {
    href: "/dashboard/saas/planos",
    label: "Planos",
    icon: Tags,
  },
  {
    href: "/dashboard/saas/comunicacao",
    label: "Comunicação",
    icon: Megaphone,
  },
  {
    href: "/dashboard/saas/suporte",
    label: "Suporte",
    icon: LifeBuoy,
  },
  {
    href: "/dashboard/saas/organizacoes",
    label: "Organizações",
    icon: Building2,
  },
];

export function SaasTabs() {
  return <TabBar items={ABAS} ariaLabel="Seções da Gestão SaaS" />;
}
