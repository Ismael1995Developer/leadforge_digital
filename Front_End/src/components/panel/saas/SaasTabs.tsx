"use client";

import {
  Bot,
  Building2,
  Coins,
  LayoutGrid,
  LifeBuoy,
  Megaphone,
  TrendingUp,
  Tags,
} from "lucide-react";
import { TabBar } from "@frontend/components/ui/TabBar";

/**
 * Abas da Gestão SaaS, da visão ao atendimento. Uma aba só entra aqui quando a
 * tela dela é entregue (sem "em breve").
 */
const ABAS = [
  {
    href: "/dashboard/saas/visao-geral",
    label: "Visão geral",
    icon: LayoutGrid,
  },
  {
    href: "/dashboard/saas/organizacoes",
    label: "Organizações",
    icon: Building2,
  },
  {
    href: "/dashboard/saas/planos",
    label: "Planos",
    icon: Tags,
  },
  {
    href: "/dashboard/saas/financeiro",
    label: "Financeiro",
    icon: Coins,
  },
  {
    href: "/dashboard/saas/comunicacao",
    label: "Comunicação",
    icon: Megaphone,
  },
  {
    href: "/dashboard/saas/crescimento",
    label: "Crescimento",
    icon: TrendingUp,
  },
  {
    href: "/dashboard/saas/ia",
    label: "IA",
    icon: Bot,
  },
  {
    href: "/dashboard/saas/suporte",
    label: "Suporte",
    icon: LifeBuoy,
  },
];

export function SaasTabs() {
  return <TabBar items={ABAS} ariaLabel="Seções da Gestão SaaS" />;
}
