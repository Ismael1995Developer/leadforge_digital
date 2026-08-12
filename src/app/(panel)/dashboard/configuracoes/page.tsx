import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { Settings } from "lucide-react";
import { getActiveSpace } from "@/lib/spaces/server";
import { ConfiguracoesGrid } from "@/components/panel/configuracoes/ConfiguracoesGrid";

export const dynamic = "force-dynamic";

/** Configurações do sistema (admin) — grade de ícones (ver ConfiguracoesGrid);
 *  clicar num ícone abre só aquela feature, em vez de rolar 20 seções. */
export default async function ConfiguracoesPage() {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (role !== "admin") redirect("/dashboard");

  const space = await getActiveSpace();

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="mb-6">
        <div className="mb-1 flex items-center gap-3">
          <Settings className="h-6 w-6 text-navy-100/70" />
          <h1 className="text-2xl font-bold text-white">Configurações</h1>
        </div>
        <p className="ml-9 text-sm text-navy-100/50">
          Integrações e ajustes do sistema.
        </p>
      </div>

      <ConfiguracoesGrid space={space} />
    </div>
  );
}
