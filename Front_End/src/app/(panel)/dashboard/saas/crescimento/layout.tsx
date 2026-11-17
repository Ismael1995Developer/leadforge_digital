import {
  BarChart3,
  LayoutGrid,
  Lightbulb,
  Megaphone,
  Tag,
  TrendingUp,
  Users,
} from "lucide-react";
import { TabBar } from "@frontend/components/ui/TabBar";

/**
 * Crescimento: indicações e afiliados, promoções (cupons), anúncios e ideias,
 * cada um numa rota própria (Feature-038). Guard e espaço: `saas/layout.tsx`.
 */
const ABAS = [
  {
    href: "/dashboard/saas/crescimento",
    label: "Visão geral",
    icon: LayoutGrid,
  },
  {
    href: "/dashboard/saas/crescimento/indicacoes",
    label: "Indicações",
    icon: Users,
  },
  {
    href: "/dashboard/saas/crescimento/promocoes",
    label: "Promoções",
    icon: Tag,
  },
  {
    href: "/dashboard/saas/crescimento/anuncios",
    label: "Anúncios",
    icon: Megaphone,
  },
  {
    href: "/dashboard/saas/crescimento/resultados",
    label: "Resultados",
    icon: BarChart3,
  },
  {
    href: "/dashboard/saas/crescimento/ideias",
    label: "Ideias",
    icon: Lightbulb,
  },
];

export default function SaasGrowthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 text-sm text-navy-100/70">
        <TrendingUp className="h-4 w-4" aria-hidden="true" />
        Crescimento
      </div>
      <TabBar items={ABAS} ariaLabel="Seções de Crescimento" />
      {children}
    </div>
  );
}
