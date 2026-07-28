"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Sun,
  LayoutDashboard,
  Users,
  ListTodo,
  Package,
  Target,
  FileText,
  MessageSquare,
  Wallet,
  Wrench,
  CalendarClock,
  KeyRound,
  Zap,
  Megaphone,
  Timer,
  Crosshair,
  Presentation,
  Ticket,
  FolderArchive,
  Palette,
  UserCog,
  Settings,
  UserCircle,
  Menu,
  X,
} from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import { SignOutButton } from "@/components/panel/SignOutButton";
import { CommandPalette } from "@/components/panel/CommandPalette";
import { PaletteHint } from "@/components/panel/PaletteHint";
import { SpaceSwitcher } from "@/components/panel/SpaceSwitcher";
import { useWhatsApp } from "@/components/panel/whatsapp/WhatsAppProvider";
import {
  SPACE_OPTIONS,
  type SpaceConfig,
  type SpaceOption,
} from "@/lib/spaces/config";

interface NavItem {
  href: string;
  label: string;
  icon: React.ElementType;
  show: boolean;
  badge?: number;
}

/**
 * Casca do painel com sidebar responsiva: estática no desktop (lg+) e em
 * drawer com hambúrguer no mobile. Client component para gerenciar o estado
 * do drawer, fechar ao navegar e destacar a rota ativa.
 */
export function PanelShell({
  space,
  spaceOptions = SPACE_OPTIONS,
  isAdmin = false,
  userName,
  userEmail,
  children,
}: {
  space: SpaceConfig;
  spaceOptions?: SpaceOption[];
  isAdmin?: boolean;
  userName: string;
  userEmail: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { accountIds, totalUnread } = useWhatsApp();

  // Fecha o drawer ao trocar de rota.
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // Trava o scroll do body enquanto o drawer está aberto.
  useEffect(() => {
    if (mobileOpen) {
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = "";
      };
    }
  }, [mobileOpen]);

  const boardHref = space.showProjects
    ? "/dashboard/projetos"
    : "/dashboard/tarefas";

  const navItems: NavItem[] = [
    { href: "/dashboard", label: space.nav.home, icon: Sun, show: true },
    {
      href: "/dashboard/visao-geral",
      label: "Dashboard",
      icon: LayoutDashboard,
      show: true,
    },
    {
      href: "/dashboard/atendimento",
      label: "Atendimento",
      icon: FaWhatsapp,
      show: accountIds.length > 0,
      badge: totalUnread,
    },
    {
      href: "/dashboard/clientes",
      label: "Clientes",
      icon: Users,
      show: space.showClients,
    },
    {
      href: "/dashboard/comercial",
      label: "Comercial",
      icon: Package,
      show: space.showCommercial,
    },
    {
      href: "/dashboard/propostas",
      label: "Propostas",
      icon: FileText,
      show: space.showCommercial,
    },
    {
      href: "/dashboard/templates",
      label: "Templates",
      icon: MessageSquare,
      show: space.showCommercial,
    },
    {
      href: "/dashboard/financeiro",
      label: space.nav.finance ?? "Financeiro",
      icon: Wallet,
      show: space.showFinance,
    },
    {
      href: "/dashboard/planejamento",
      label: "Planejamento",
      icon: CalendarClock,
      show: Boolean(space.showBillPlanning),
    },
    {
      href: "/dashboard/ferramentas",
      label: space.nav.tools ?? "Ferramentas",
      icon: Wrench,
      show: space.showFinance,
    },
    {
      href: "/dashboard/acessos",
      label: "Acessos",
      icon: KeyRound,
      show: Boolean(space.showAccessVault),
    },
    {
      href: "/dashboard/automacoes",
      label: "Automações",
      icon: Zap,
      show: space.showAutomations,
    },
    {
      href: "/dashboard/crm",
      label: "CRM",
      icon: Target,
      show: Boolean(space.showCrm),
    },
    {
      href: "/dashboard/campanhas",
      label: "Tráfego",
      icon: Megaphone,
      show: Boolean(space.showCampaigns),
    },
    {
      href: "/dashboard/jornada",
      label: "Jornada",
      icon: Timer,
      show: Boolean(space.showJourney),
    },
    {
      href: "/dashboard/tickets",
      label: "Tickets",
      icon: Ticket,
      show: Boolean(space.showTickets),
    },
    {
      href: "/dashboard/arquivos",
      label: "Arquivos",
      icon: FolderArchive,
      show: Boolean(space.showFiles),
    },
    {
      href: "/dashboard/marca",
      label: "Marca",
      icon: Palette,
      show: isAdmin && Boolean(space.showTickets),
    },
    {
      href: "/dashboard/reunioes",
      label: "Reuniões",
      icon: Presentation,
      show: Boolean(space.showMeetings),
    },
    { href: boardHref, label: space.nav.board, icon: ListTodo, show: true },
    {
      href: "/dashboard/foco",
      label: "Foco",
      icon: Crosshair,
      show: !space.showProjects,
    },
    {
      href: "/dashboard/conta",
      label: "Conta",
      icon: UserCircle,
      show: true,
    },
    {
      href: "/dashboard/usuarios",
      label: "Usuários",
      icon: UserCog,
      show: isAdmin,
    },
    {
      href: "/dashboard/configuracoes",
      label: "Configurações",
      icon: Settings,
      show: isAdmin,
    },
  ].filter((i) => i.show);

  const isActive = (href: string) =>
    href === "/dashboard"
      ? pathname === "/dashboard"
      : pathname === href || pathname.startsWith(href + "/");

  const sidebarContent = (
    <div className="flex h-full flex-col">
      {/* Produto + seletor de espaço */}
      <div className="border-b border-white/5 p-3">
        <p className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-widest text-navy-100/30">
          LeadForge <span className="text-navy-100/50">OS</span>
        </p>
        <SpaceSwitcher options={spaceOptions} activeId={space.id} />
      </div>

      {/* Navegação */}
      <nav className="flex-1 overflow-y-auto p-3">
        <div className="mb-3 hidden lg:block">
          <PaletteHint />
        </div>
        <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wider text-navy-100/30">
          Menu
        </p>
        <ul className="space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href);
            return (
              <li key={item.href + item.label}>
                <Link
                  href={item.href}
                  className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-all ${
                    active
                      ? "bg-white/10 font-medium text-white"
                      : "text-navy-100/70 hover:bg-white/5 hover:text-white"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="flex-1">{item.label}</span>
                  {Boolean(item.badge) && (
                    <span className="flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-emerald-500 px-1 text-[11px] font-bold text-white">
                      {item.badge! > 99 ? "99+" : item.badge}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Usuário + Logout */}
      <div className="border-t border-white/5 p-3">
        <div className="mb-1 px-3 py-2">
          <p className="truncate text-sm font-medium text-white">{userName}</p>
          <p className="truncate text-xs text-navy-100/40">{userEmail}</p>
        </div>
        <SignOutButton />
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-navy-950">
      {/* Sidebar desktop */}
      <aside className="print-hide hidden w-60 shrink-0 flex-col border-r border-white/5 bg-navy-900/80 lg:flex">
        {sidebarContent}
      </aside>

      {/* Drawer mobile */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="absolute left-0 top-0 h-full w-64 max-w-[82%] overflow-y-auto border-r border-white/10 bg-navy-900 shadow-2xl">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Fechar menu"
              className="absolute right-2 top-2 z-10 rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Coluna principal */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Barra superior mobile */}
        <header className="print-hide flex items-center gap-3 border-b border-white/5 bg-navy-900/80 px-4 py-3 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Abrir menu"
            className="rounded-lg p-1.5 text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
          >
            <Menu className="h-6 w-6" />
          </button>
          <span className="truncate font-bold text-white">{space.name}</span>
        </header>

        <main className="min-w-0 flex-1 overflow-auto">{children}</main>
      </div>

      {/* Captura Rápida (Cmd/Ctrl+K) */}
      <CommandPalette
        homeLabel={space.nav.home}
        boardLabel={space.nav.board}
        boardHref={boardHref}
        showClients={space.showClients}
        showCommercial={space.showCommercial}
        showCrm={space.showCrm}
        showFinance={space.showFinance}
        showAutomations={space.showAutomations}
      />
    </div>
  );
}
