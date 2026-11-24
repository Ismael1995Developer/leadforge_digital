import {
  Bell,
  ClipboardList,
  Gift,
  LayoutGrid,
  LifeBuoy,
  ListChecks,
  Smile,
  Sparkles,
} from "lucide-react";
import { TabBar } from "@frontend/components/ui/TabBar";

/**
 * Experiência do Cliente: o que o cliente SaaS vive depois de assinar
 * (Feature-052). Cada sub-aba entra quando a tela dela é entregue; as demais
 * (fidelidade, NPS, notificações, lista de espera, recuperação) vêm nas
 * Features 053 a 057. Guard e espaço: `saas/layout.tsx`.
 */
const ICONE = "h-3.5 w-3.5";

const ABAS = [
  {
    href: "/dashboard/saas/experiencia",
    label: "Visão geral",
    icon: <LayoutGrid className={ICONE} aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/experiencia/onboarding",
    label: "Onboarding",
    icon: <ListChecks className={ICONE} aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/experiencia/nps",
    label: "NPS",
    icon: <Smile className={ICONE} aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/experiencia/lista-espera",
    label: "Lista de espera",
    icon: <ClipboardList className={ICONE} aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/experiencia/fidelidade",
    label: "Fidelidade",
    icon: <Gift className={ICONE} aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/experiencia/recuperacao",
    label: "Recuperação",
    icon: <LifeBuoy className={ICONE} aria-hidden="true" />,
  },
  {
    href: "/dashboard/saas/experiencia/notificacoes",
    label: "Notificações",
    icon: <Bell className={ICONE} aria-hidden="true" />,
  },
];

export default function SaasExperienceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 text-sm text-navy-100/70">
        <Sparkles className="h-4 w-4" aria-hidden="true" />
        Experiência do Cliente
      </div>
      <TabBar items={ABAS} ariaLabel="Seções de Experiência do Cliente" />
      {children}
    </div>
  );
}
