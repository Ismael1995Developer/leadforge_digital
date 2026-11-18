"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  ListTodo,
  Package,
  Wallet,
  ShoppingCart,
  Wrench,
  CalendarClock,
  KeyRound,
  Zap,
  Megaphone,
  Timer,
  Crosshair,
  MapPin,
  Presentation,
  Ticket,
  FolderArchive,
  FileBarChart2,
  Palette,
  Settings,
  Menu,
  X,
  ChevronsLeft,
  ChevronsRight,
  FolderKanban,
  Layers,
} from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import { cn } from "@/utils/utils";
import { SignOutButton } from "@frontend/components/panel/SignOutButton";
import { CommandPalette } from "@frontend/components/panel/CommandPalette";
import { PaletteHint } from "@frontend/components/panel/PaletteHint";
import { SpaceSwitcher } from "@frontend/components/panel/SpaceSwitcher";
import { NotificationBell } from "@frontend/components/panel/notificacoes/NotificationBell";
import { PresenceBeacon } from "@frontend/components/panel/PresenceBeacon";
import { ThemeToggle } from "@frontend/components/ui/ThemeToggle";
import { useWhatsAppSummary } from "@frontend/components/panel/whatsapp/WhatsAppProvider";
import {
  projectsLabel,
  SPACE_OPTIONS,
  type SpaceConfig,
  type SpaceOption,
} from "@backend/lib/spaces/config";

interface NavItem {
  href: string;
  label: string;
  icon: React.ElementType;
  show: boolean;
  badge?: number;
}

/** Preferência de sidebar recolhida, por navegador. */
const CHAVE_SIDEBAR = "leadforge:sidebar-colapsada";

/**
 * Casca do painel com sidebar responsiva: estática no desktop (lg+) e em
 * drawer com hambúrguer no mobile. Client component para gerenciar o estado
 * do drawer, fechar ao navegar e destacar a rota ativa.
 */
export function PanelShell({
  space,
  spaceOptions = SPACE_OPTIONS,
  isAdmin = false,
  isMasterAdmin = false,
  userName,
  userEmail,
  children,
}: {
  space: SpaceConfig;
  spaceOptions?: SpaceOption[];
  isAdmin?: boolean;
  /** Só controla a exibição do item; as páginas exigem Master de novo. */
  isMasterAdmin?: boolean;
  userName: string;
  userEmail: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { accountIds, totalUnread } = useWhatsAppSummary();

  const drawerRef = useRef<HTMLElement | null>(null);
  const abrirMenuRef = useRef<HTMLButtonElement | null>(null);

  // Sidebar recolhida (só ícones) no desktop. Começa expandida e só aplica a
  // preferência salva depois da montagem — ler localStorage no primeiro render
  // causaria divergência de hidratação entre servidor e cliente.
  const [colapsada, setColapsada] = useState(false);

  useEffect(() => {
    setColapsada(localStorage.getItem(CHAVE_SIDEBAR) === "1");
  }, []);

  const alternarColapso = useCallback(() => {
    setColapsada((v) => {
      const proximo = !v;
      localStorage.setItem(CHAVE_SIDEBAR, proximo ? "1" : "0");
      return proximo;
    });
  }, []);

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

  const fecharDrawer = useCallback(() => {
    setMobileOpen(false);
    // Devolve o foco para o botão que abriu — sem isso o teclado volta ao topo
    // da página e o usuário perde o contexto de navegação.
    abrirMenuRef.current?.focus();
  }, []);

  /**
   * Drawer acessível: Escape fecha e o Tab fica preso dentro dele enquanto
   * aberto. Sem isso, o teclado continuava percorrendo o conteúdo atrás do
   * overlay, que está visualmente inacessível.
   */
  useEffect(() => {
    if (!mobileOpen) return;

    const focaveis = () =>
      Array.from(
        drawerRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((el) => el.offsetParent !== null);

    focaveis()[0]?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        fecharDrawer();
        return;
      }
      if (e.key !== "Tab") return;
      const itens = focaveis();
      if (itens.length === 0) return;
      const primeiro = itens[0];
      const ultimo = itens[itens.length - 1];
      if (e.shiftKey && document.activeElement === primeiro) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && document.activeElement === ultimo) {
        e.preventDefault();
        primeiro.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen, fecharDrawer]);

  const boardHref = space.showProjects
    ? "/dashboard/projetos"
    : "/dashboard/tarefas";

  const navItems: NavItem[] = [
    {
      href: "/dashboard",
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
      // Propostas, Templates e CRM viraram abas internas de Comercial (ver
      // Comercial.tsx) — não são mais itens próprios da sidebar, mas as
      // rotas /dashboard/propostas, /templates e /crm continuam existindo
      // (deep-link do funil do Dashboard, favoritos, etc.).
      show: space.showCommercial,
    },
    {
      href: "/dashboard/financeiro",
      label: space.nav.finance ?? "Financeiro",
      icon: Wallet,
      show: space.showFinance,
    },
    {
      href: "/dashboard/gastos-variaveis",
      label: "Gastos Variáveis",
      icon: ShoppingCart,
      show: Boolean(space.showVariableExpenses),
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
      href: "/dashboard/campanhas",
      label: "Tráfego",
      icon: Megaphone,
      show: Boolean(space.showCampaigns),
    },
    {
      href: "/dashboard/prospeccao/google-maps",
      // "Prospecção" sozinho colide com o pipeline padrão do CRM (renomeado
      // de "Comercial" pra "Prospecção" em crm_prospeccao_aquisicao_digital)
      // — nome mais específico aqui só pra desambiguar no menu, sem mudar
      // URL/rota/estrutura interna nenhuma.
      label: "Prospecção Google Maps",
      icon: MapPin,
      show: Boolean(space.showProspecting),
    },
    {
      href: "/dashboard/jornada",
      label: "Jornada",
      icon: Timer,
      show: Boolean(space.showJourney),
    },
    {
      // Área de Projetos (ProjectPlan) — rota própria: /dashboard/projetos
      // é o Kanban de engenharia solar (`showProjects`), outro domínio. O
      // rótulo vem do espaço ("Desenvolvimento" no Ultratech Sistemas).
      href: "/dashboard/planejamentos",
      label: projectsLabel(space),
      icon: FolderKanban,
      show: Boolean(space.showProjectWorkspace),
    },
    {
      href: "/dashboard/tickets",
      label: "Tickets",
      icon: Ticket,
      show: Boolean(space.showTickets),
    },
    {
      href: "/dashboard/saas",
      label: "Gestão SaaS",
      icon: Layers,
      show: isMasterAdmin && Boolean(space.showSaasAdmin),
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
    {
      href: "/dashboard/relatorios",
      label: "Relatórios",
      icon: FileBarChart2,
      show: Boolean(space.showReports),
    },
    { href: boardHref, label: space.nav.board, icon: ListTodo, show: true },
    {
      href: "/dashboard/foco",
      label: "Foco",
      icon: Crosshair,
      show: !space.showProjects,
    },
    {
      href: "/dashboard/configuracoes",
      label: "Configurações",
      icon: Settings,
      // Aberta a qualquer usuário logado — "Conta" e "Usuários" (antes itens
      // próprios da sidebar) viraram ícones dentro dela (ver
      // ConfiguracoesGrid): quem não é admin só enxerga o de Conta.
      show: true,
    },
  ].filter((i) => i.show);

  const isActive = (href: string) =>
    href === "/dashboard"
      ? pathname === "/dashboard"
      : pathname === href || pathname.startsWith(href + "/");

  /**
   * `compacta` só é usado pela sidebar do desktop. O drawer mobile sempre
   * renderiza a versão completa — lá o espaço não é o problema.
   */
  const conteudoSidebar = (compacta: boolean) => (
    <div className="flex h-full flex-col">
      {/* Produto + sino de notificações + seletor de espaço */}
      <div className="border-b border-white/5 p-3">
        <div
          className={cn(
            "mb-2 flex items-center",
            compacta ? "justify-center" : "justify-between px-1",
          )}
        >
          {!compacta && (
            <p className="text-[10px] font-semibold uppercase tracking-widest text-navy-100/30">
              LeadForge <span className="text-navy-100/50">OS</span>
            </p>
          )}
          <NotificationBell compact={compacta} />
        </div>
        {compacta ? (
          <p
            className="text-center text-sm font-bold text-navy-100/50"
            title="LeadForge OS"
          >
            LF
          </p>
        ) : (
          <SpaceSwitcher options={spaceOptions} activeId={space.id} />
        )}
      </div>

      {/* Navegação */}
      <nav className="flex-1 overflow-y-auto p-3">
        {!compacta && (
          <div className="mb-3 hidden lg:block">
            <PaletteHint />
          </div>
        )}
        {!compacta && (
          <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wider text-navy-100/30">
            Menu
          </p>
        )}
        <ul className="space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href);
            return (
              <li key={item.href + item.label}>
                <Link
                  href={item.href}
                  // No modo compacto o rótulo some visualmente, então title dá
                  // o tooltip no mouse e aria-label mantém o nome acessível a
                  // leitor de tela — o ícone sozinho não identifica o destino.
                  title={compacta ? item.label : undefined}
                  aria-label={compacta ? item.label : undefined}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative flex items-center gap-2.5 rounded-lg text-sm transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400",
                    compacta ? "justify-center px-2 py-2.5" : "px-3 py-2",
                    active
                      ? "bg-white/10 font-medium text-white"
                      : "text-navy-100/70 hover:bg-white/5 hover:text-white",
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {!compacta && <span className="flex-1">{item.label}</span>}
                  {Boolean(item.badge) &&
                    (compacta ? (
                      // Compacto: ponto sobre o ícone, para o contador não
                      // cobrir o próprio ícone.
                      <span
                        className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-emerald-500"
                        aria-hidden="true"
                      />
                    ) : (
                      <span className="flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-emerald-500 px-1 text-[11px] font-bold text-white">
                        {item.badge! > 99 ? "99+" : item.badge}
                      </span>
                    ))}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Usuário + Logout */}
      <div className="border-t border-white/5 p-3">
        <ThemeToggle compact={compacta} />
        {!compacta && (
          <div className="mb-1 px-3 py-2">
            <p className="truncate text-sm font-medium text-white">
              {userName}
            </p>
            <p className="truncate text-xs text-navy-100/40">{userEmail}</p>
          </div>
        )}
        <SignOutButton />
      </div>
    </div>
  );

  return (
    // h-[100dvh] com fallback: no celular, 100vh conta a barra do navegador
    // que some ao rolar, deixando uma faixa cortada no rodapé. TETO real (não
    // só `min-h-screen`, que só garante um piso): sem isso, conteúdo mais alto
    // que a viewport em qualquer região (ex.: lista de navegação da sidebar
    // com muitos itens) empurra a casca INTEIRA pra além da viewport, e o
    // `<main>` some no meio do caminho — em vez de rolar SÓ a região que
    // excedeu, a página inteira passa a rolar, com um vão vazio sobrando
    // abaixo do conteúdo real (ex.: Kanban de Tarefas). `overflow-hidden`
    // garante que só as regiões internas (nav da sidebar, `<main>`) rolem.
    <div className="flex h-screen overflow-hidden bg-navy-950 [@supports(height:100dvh)]:h-[100dvh]">
      {/* Presença: uma batida por minuto, só com aba visível e uso real.
          Não renderiza nada — ver PresenceBeacon. */}
      <PresenceBeacon space={space.id} />
      {/* Sidebar desktop — largura alterna entre expandida e só ícones. */}
      <aside
        className={cn(
          "print-hide hidden min-h-0 shrink-0 flex-col border-r border-white/5 bg-navy-900/80 transition-[width] duration-200 lg:flex",
          colapsada ? "w-[4.5rem]" : "w-60",
        )}
      >
        {conteudoSidebar(colapsada)}
        <button
          type="button"
          onClick={alternarColapso}
          aria-label={colapsada ? "Expandir menu" : "Recolher menu"}
          title={colapsada ? "Expandir menu" : "Recolher menu"}
          className="flex h-10 items-center justify-center gap-2 border-t border-white/5 text-xs text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-400"
        >
          {colapsada ? (
            <ChevronsRight className="h-4 w-4" aria-hidden="true" />
          ) : (
            <>
              <ChevronsLeft className="h-4 w-4" aria-hidden="true" />
              Recolher
            </>
          )}
        </button>
      </aside>

      {/* Drawer mobile */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menu de navegação"
        >
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={fecharDrawer}
            aria-hidden="true"
          />
          <aside
            ref={drawerRef}
            className="absolute left-0 top-0 h-full w-64 max-w-[82%] overflow-y-auto border-r border-white/10 bg-navy-900 shadow-2xl"
          >
            <button
              type="button"
              onClick={fecharDrawer}
              aria-label="Fechar menu"
              className="absolute right-1 top-1 z-10 flex h-11 w-11 items-center justify-center rounded-lg text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
            {conteudoSidebar(false)}
          </aside>
        </div>
      )}

      {/* Coluna principal */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Barra superior mobile */}
        <header className="print-hide flex shrink-0 items-center gap-2 border-b border-white/5 bg-navy-900/80 px-2 py-1.5 lg:hidden">
          {/* 44x44: área de toque mínima recomendada (WCAG 2.5.5). Antes eram
              36x36 — e este é o único acesso à navegação no celular. */}
          <button
            ref={abrirMenuRef}
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Abrir menu"
            aria-expanded={mobileOpen}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
          >
            <Menu className="h-6 w-6" aria-hidden="true" />
          </button>
          <span className="truncate font-bold text-white">{space.name}</span>
        </header>

        <main className="min-h-0 min-w-0 flex-1 overflow-auto">{children}</main>
      </div>

      {/* Captura Rápida (Cmd/Ctrl+K) */}
      <CommandPalette
        boardLabel={space.nav.board}
        boardHref={boardHref}
        showClients={space.showClients}
        showCommercial={space.showCommercial}
        showCrm={space.showCrm}
        showFinance={space.showFinance}
        showAutomations={space.showAutomations}
        showVariableExpenses={Boolean(space.showVariableExpenses)}
      />
    </div>
  );
}
