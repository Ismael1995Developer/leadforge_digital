"use client";

import {
  Bot,
  Building2,
  Coins,
  LayoutGrid,
  LifeBuoy,
  Sparkles,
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
    icon: <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/organizacoes",
    label: "Organizações",
    icon: <Building2 className="h-3.5 w-3.5" aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/planos",
    label: "Planos",
    icon: <Tags className="h-3.5 w-3.5" aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/financeiro",
    label: "Financeiro",
    icon: <Coins className="h-3.5 w-3.5" aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/comunicacao",
    label: "Comunicação",
    icon: <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/crescimento",
    label: "Crescimento",
    icon: <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/experiencia",
    label: "Experiência do Cliente",
    icon: <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/ia",
    label: "IA",
    icon: <Bot className="h-3.5 w-3.5" aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/suporte",
    label: "Suporte",
    icon: <LifeBuoy className="h-3.5 w-3.5" aria-hidden="true" />,
  },
];

export function SaasTabs() {
  return <TabBar items={ABAS} ariaLabel="Seções da Gestão SaaS" />;
}
