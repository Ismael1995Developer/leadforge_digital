import { auth } from "@/auth";
import { LayoutDashboard } from "lucide-react";

export default async function DashboardPage() {
  const session = await auth();

  return (
    <div className="p-8">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-1">
          <LayoutDashboard className="h-6 w-6 text-orange-400" />
          <h1 className="text-2xl font-bold text-white">Dashboard</h1>
        </div>
        <p className="text-navy-100/50 text-sm ml-9">
          Bem-vindo, {session?.user?.name ?? "Admin"}
        </p>
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/5 backdrop-blur-xl p-8 text-center">
        <div className="w-16 h-16 rounded-2xl bg-orange-500/10 border border-orange-500/20 flex items-center justify-center mx-auto mb-4">
          <LayoutDashboard className="h-8 w-8 text-orange-400" />
        </div>
        <h2 className="text-white font-bold text-lg mb-2">
          LeadForge OS — em construção
        </h2>
        <p className="text-navy-100/50 text-sm max-w-sm mx-auto">
          O painel de gestão está sendo desenvolvido. Em breve aqui aparecerão
          clientes, tarefas, relatórios e automações.
        </p>
      </div>
    </div>
  );
}
