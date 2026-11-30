import { Bell, Newspaper, Wrench } from "lucide-react";
import { TabBar } from "@frontend/components/ui/TabBar";

/**
 * Comunicação: novidades (Feature-020), comunicados ao sino do cliente
 * (Feature-053.2) e manutenção programada (Feature-064). Guard e espaço:
 * `saas/layout.tsx`.
 */
const ICONE = "h-3.5 w-3.5";

const ABAS = [
  {
    href: "/dashboard/saas/comunicacao",
    label: "Novidades",
    icon: <Newspaper className={ICONE} aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/comunicacao/comunicados",
    label: "Comunicados",
    icon: <Bell className={ICONE} aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/comunicacao/manutencao",
    label: "Manutenção programada",
    icon: <Wrench className={ICONE} aria-hidden="true" />,
  },
];

export default function SaasCommunicationLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-6">
      <TabBar items={ABAS} ariaLabel="Seções de Comunicação" />
      {children}
    </div>
  );
}
