"use client";

import {
  Blocks,
  Bot,
  Building2,
  Coins,
  LayoutGrid,
  LifeBuoy,
  Megaphone,
  Scale,
  Sparkles,
  Tags,
  TrendingUp,
} from "lucide-react";
import type { ReactNode } from "react";
import { TabBar } from "@frontend/components/ui/TabBar";
import { SAAS_NAV } from "./saas-nav";

const ICON: Record<(typeof SAAS_NAV)[number]["href"], ReactNode> = {
  "/dashboard/saas/visao-geral": (
    <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
  ),
  "/dashboard/saas/organizacoes": (
    <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
  ),
  "/dashboard/saas/planos": <Tags className="h-3.5 w-3.5" aria-hidden="true" />,
  "/dashboard/saas/financeiro": (
    <Coins className="h-3.5 w-3.5" aria-hidden="true" />
  ),
  "/dashboard/saas/comunicacao": (
    <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
  ),
  "/dashboard/saas/crescimento": (
    <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
  ),
  "/dashboard/saas/experiencia": (
    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
  ),
  "/dashboard/saas/ia": <Bot className="h-3.5 w-3.5" aria-hidden="true" />,
  "/dashboard/saas/monitoramento": (
    <Scale className="h-3.5 w-3.5" aria-hidden="true" />
  ),
  "/dashboard/saas/suporte": (
    <LifeBuoy className="h-3.5 w-3.5" aria-hidden="true" />
  ),
  "/dashboard/saas/modulos": (
    <Blocks className="h-3.5 w-3.5" aria-hidden="true" />
  ),
};

/** Abas da Gestão SaaS. Gestão de Módulos fica depois de Suporte. */
export function SaasTabs() {
  return (
    <TabBar
      items={SAAS_NAV.map((item) => ({
        ...item,
        icon: ICON[item.href],
      }))}
      ariaLabel="Seções da Gestão SaaS"
    />
  );
}
