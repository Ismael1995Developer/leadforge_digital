import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { Plug, Settings } from "lucide-react";
import { WhatsAppSettings } from "@/components/panel/configuracoes/WhatsAppSettings";

export const dynamic = "force-dynamic";

/** Configurações do sistema (admin). Hoje: Integrações → WhatsApp. */
export default async function ConfiguracoesPage() {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (role !== "admin") redirect("/dashboard");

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

      <section>
        <div className="mb-3 flex items-center gap-2">
          <Plug className="h-4 w-4 text-emerald-300" />
          <h2 className="text-sm font-semibold text-white">
            Integrações · WhatsApp
          </h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          Conecte um número por espaço lendo o QR code. Use números dedicados ao
          atendimento — a conexão é não-oficial e tem risco de bloqueio. A API
          oficial (Cloud) entra numa fase seguinte.
        </p>
        <WhatsAppSettings />
      </section>
    </div>
  );
}
