import { auth } from "@/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Sun, LayoutDashboard, Users, ListTodo } from "lucide-react";
import { SignOutButton } from "@/components/panel/SignOutButton";
import { CommandPalette } from "@/components/panel/CommandPalette";
import { PaletteHint } from "@/components/panel/PaletteHint";

export default async function PanelLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session) redirect("/login");

  return (
    <div className="min-h-screen bg-navy-950 flex">
      {/* Sidebar */}
      <aside className="w-60 bg-navy-900/80 border-r border-white/5 flex flex-col shrink-0">
        {/* Logo */}
        <div className="p-5 border-b border-white/5">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-orange-500 to-orange-400 flex items-center justify-center shrink-0">
              <span className="text-white font-black text-sm leading-none">
                L
              </span>
            </div>
            <span className="text-white font-bold text-sm">
              LeadForge <span className="text-orange-400">OS</span>
            </span>
          </div>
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
                Meu Dia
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
            <li>
              <Link
                href="/dashboard/clientes"
                className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-navy-100/70 hover:bg-white/5 hover:text-white transition-all text-sm"
              >
                <Users className="h-4 w-4" />
                Clientes
              </Link>
            </li>
            <li>
              <Link
                href="/dashboard/tarefas"
                className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-navy-100/70 hover:bg-white/5 hover:text-white transition-all text-sm"
              >
                <ListTodo className="h-4 w-4" />
                Tarefas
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
      <CommandPalette />
    </div>
  );
}
