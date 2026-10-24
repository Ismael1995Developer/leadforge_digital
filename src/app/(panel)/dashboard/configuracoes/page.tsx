import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { Settings } from "lucide-react";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { isMasterAdmin } from "@backend/lib/auth-guard";
import { getAdminAccess } from "@backend/lib/tenant/ownership";
import { ConfiguracoesGrid } from "@frontend/components/panel/configuracoes/ConfiguracoesGrid";
import { PanelPage } from "@frontend/components/panel/PanelPage";

export const dynamic = "force-dynamic";

/**
 * Configurações do sistema — grade de ícones (ver ConfiguracoesGrid); clicar
 * num ícone abre só aquela feature, em vez de rolar 20 seções. Aberta a
 * qualquer usuário logado (não só admin): quem não é admin só enxerga o
 * ícone "Conta" na grade — as demais features continuam exclusivas de admin,
 * filtradas dentro do próprio ConfiguracoesGrid. Isso é o que permite tirar
 * "Conta" e "Usuários" da sidebar principal sem tirar o acesso de ninguém à
 * própria conta.
 */
export default async function ConfiguracoesPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const isAdmin =
    (session.user as { role?: string } | undefined)?.role === "admin";
  // `isMasterAdmin` não vem do JWT de propósito (Fase 7.3) — sempre relida do
  // banco. Só decide se o ÍCONE aparece; a rota em si é protegida de novo por
  // `requireMasterAdmin()` no próprio server component da página dedicada.
  const isMaster =
    isAdmin && session.user.id ? await isMasterAdmin(session.user.id) : false;
  // Configurar o sistema é do DONO da conta (ou Master). Admin operacional
  // continua com o painel, só não configura — ver lib/tenant/ownership.
  const acesso = await getAdminAccess();
  const isTenantAdmin = Boolean(acesso && (acesso.master || acesso.owner));

  const space = await getActiveSpace();

  return (
    <PanelPage>
      <div className="mb-6">
        <div className="mb-1 flex items-center gap-3">
          <Settings className="h-6 w-6 text-navy-100/70" />
          <h1 className="text-2xl font-bold text-white">Configurações</h1>
        </div>
        <p className="ml-9 text-sm text-navy-100/50">
          {isAdmin
            ? "Integrações e ajustes do sistema."
            : "Sua conta e preferências de acesso."}
        </p>
      </div>

      <ConfiguracoesGrid
        space={space}
        isTenantAdmin={isTenantAdmin}
        isMasterAdmin={isMaster}
      />
    </PanelPage>
  );
}
