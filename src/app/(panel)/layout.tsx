import { auth } from "@/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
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
  Zap,
  Megaphone,
} from "lucide-react";
import { SignOutButton } from "@/components/panel/SignOutButton";
import { CommandPalette } from "@/components/panel/CommandPalette";
import { PaletteHint } from "@/components/panel/PaletteHint";
import { SpaceSwitcher } from "@/components/panel/SpaceSwitcher";
import { getActiveSpace } from "@/lib/spaces/server";
import { SPACE_OPTIONS } from "@/lib/spaces/config";
import { TaskTimerProvider } from "@/lib/tarefas/timer-context";

export default async function PanelLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session) redirect("/login");

  const space = await getActiveSpace();

  return (
    <TaskTimerProvider>
      <div className="min-h-screen bg-navy-950 flex">
        {/* Sidebar */}
        <aside className="w-60 bg-navy-900/80 border-r border-white/5 flex flex-col shrink-0">
          {/* Produto + seletor de espaço */}
          <div className="p-3 border-b border-white/5">
            <p className="px-1 mb-2 text-[10px] font-semibold uppercase tracking-widest text-navy-100/30">
              LeadForge <span className="text-navy-100/50">OS</span>
            </p>
            <SpaceSwitcher options={SPACE_OPTIONS} activeId={space.id} />
          </div>

          {/* Navegação */}
          <nav className="flex-1 p-3">
            <div className="mb-3">
              <PaletteHint />
            </div>
            <p className="text-navy-100/30 text-xs font-semibold uppercase tracking-wider px-3 mb-2">
              Menu
            </p>
            <ul className="space-y-0.5">
              <li>
                <Link
                  href="/dashboard"
                  className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-navy-100/70 hover:bg-white/5 hover:text-white transition-all text-sm"
                >
                  <Sun className="h-4 w-4" />
                  {space.nav.home}
                </Link>
              </li>
              <li>
                <Link
                  href="/dashboard/visao-geral"
                  className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-navy-100/70 hover:bg-white/5 hover:text-white transition-all text-sm"
                >
                  <LayoutDashboard className="h-4 w-4" />
                  Dashboard
                </Link>
              </li>
              {space.showClients && (
                <li>
                  <Link
                    href="/dashboard/clientes"
                    className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-navy-100/70 hover:bg-white/5 hover:text-white transition-all text-sm"
                  >
                    <Users className="h-4 w-4" />
                    Clientes
                  </Link>
                </li>
              )}
              {space.showCommercial && (
                <li>
                  <Link
                    href="/dashboard/comercial"
                    className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-navy-100/70 hover:bg-white/5 hover:text-white transition-all text-sm"
                  >
                    <Package className="h-4 w-4" />
                    Comercial
                  </Link>
                </li>
              )}
              {space.showCommercial && (
                <li>
                  <Link
                    href="/dashboard/propostas"
                    className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-navy-100/70 hover:bg-white/5 hover:text-white transition-all text-sm"
                  >
                    <FileText className="h-4 w-4" />
                    Propostas
                  </Link>
                </li>
              )}
              {space.showCommercial && (
                <li>
                  <Link
                    href="/dashboard/templates"
                    className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-navy-100/70 hover:bg-white/5 hover:text-white transition-all text-sm"
                  >
                    <MessageSquare className="h-4 w-4" />
                    Templates
                  </Link>
                </li>
              )}
              {space.showFinance && (
                <li>
                  <Link
                    href="/dashboard/financeiro"
                    className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-navy-100/70 hover:bg-white/5 hover:text-white transition-all text-sm"
                  >
                    <Wallet className="h-4 w-4" />
                    Financeiro
                  </Link>
                </li>
              )}
              {space.showFinance && (
                <li>
                  <Link
                    href="/dashboard/ferramentas"
                    className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-navy-100/70 hover:bg-white/5 hover:text-white transition-all text-sm"
                  >
                    <Wrench className="h-4 w-4" />
                    Ferramentas
                  </Link>
                </li>
              )}
              {space.showAutomations && (
                <li>
                  <Link
                    href="/dashboard/automacoes"
                    className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-navy-100/70 hover:bg-white/5 hover:text-white transition-all text-sm"
                  >
                    <Zap className="h-4 w-4" />
                    Automações
                  </Link>
                </li>
              )}
              {space.showCrm && (
                <li>
                  <Link
                    href="/dashboard/crm"
                    className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-navy-100/70 hover:bg-white/5 hover:text-white transition-all text-sm"
                  >
                    <Target className="h-4 w-4" />
                    CRM
                  </Link>
                </li>
              )}
              {space.showCampaigns && (
                <li>
                  <Link
                    href="/dashboard/campanhas"
                    className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-navy-100/70 hover:bg-white/5 hover:text-white transition-all text-sm"
                  >
                    <Megaphone className="h-4 w-4" />
                    Tráfego
                  </Link>
                </li>
              )}
              <li>
                <Link
                  href={
                    space.showProjects
                      ? "/dashboard/projetos"
                      : "/dashboard/tarefas"
                  }
                  className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-navy-100/70 hover:bg-white/5 hover:text-white transition-all text-sm"
                >
                  <ListTodo className="h-4 w-4" />
                  {space.nav.board}
                </Link>
              </li>
            </ul>
          </nav>

          {/* Usuário + Logout */}
          <div className="p-3 border-t border-white/5">
            <div className="px-3 py-2 mb-1">
              <p className="text-white text-sm font-medium truncate">
                {session.user?.name ?? "Admin"}
              </p>
              <p className="text-navy-100/40 text-xs truncate">
                {session.user?.email}
              </p>
            </div>
            <SignOutButton />
          </div>
        </aside>

        {/* Conteúdo principal */}
        <main className="flex-1 overflow-auto">{children}</main>

        {/* Captura Rápida (Cmd/Ctrl+K) — disponível em todo o painel */}
        <CommandPalette
          homeLabel={space.nav.home}
          boardLabel={space.nav.board}
          boardHref={
            space.showProjects ? "/dashboard/projetos" : "/dashboard/tarefas"
          }
          showClients={space.showClients}
          showCommercial={space.showCommercial}
          showCrm={space.showCrm}
          showFinance={space.showFinance}
          showAutomations={space.showAutomations}
        />
      </div>
    </TaskTimerProvider>
  );
}
