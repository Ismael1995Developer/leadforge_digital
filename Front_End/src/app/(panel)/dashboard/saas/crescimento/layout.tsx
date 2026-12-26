import {
  BarChart3,
  LayoutGrid,
  Lightbulb,
  Handshake,
  IdCard,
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
/** Ícones já renderizados: o `TabBar` é de cliente (Bug-035). */
const ICONE = "h-3.5 w-3.5";

const ABAS = [
  {
    href: "/dashboard/saas/crescimento",
    label: "Visão geral",
    icon: <LayoutGrid className={ICONE} aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/crescimento/indicacoes",
    label: "Indicações",
    icon: <Users className={ICONE} aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/crescimento/promocoes",
    label: "Promoções",
    icon: <Tag className={ICONE} aria-hidden="true" />,
  },
  {
    // Feature-078: convênios (OAB, associações) e adesões.
    href: "/dashboard/saas/crescimento/convenios",
    label: "Convênios",
    icon: <IdCard className={ICONE} aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/crescimento/anuncios",
    label: "Anúncios",
    icon: <Megaphone className={ICONE} aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/crescimento/resultados",
    label: "Resultados",
    icon: <BarChart3 className={ICONE} aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/crescimento/ideias",
    label: "Ideias",
    icon: <Lightbulb className={ICONE} aria-hidden="true" />,
  },
  {
    // Feature-047.3: afiliados, campanhas, links e comissões.
    href: "/dashboard/saas/crescimento/afiliacao",
    label: "Afiliação",
    icon: <Handshake className={ICONE} aria-hidden="true" />,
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
