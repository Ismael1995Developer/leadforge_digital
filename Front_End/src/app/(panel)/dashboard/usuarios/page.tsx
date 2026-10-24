import { redirect } from "next/navigation";
import { MonitoramentoPanel } from "@frontend/components/panel/usuarios/MonitoramentoPanel";
import { getAdminAccess } from "@backend/lib/tenant/ownership";

export const dynamic = "force-dynamic";

/**
 * Configurações → Usuários (cadastro + monitoramento).
 *
 * Exclusiva do DONO da conta e do Administrador Master. Admin operacional e
 * colaborador não entram — nem por URL direta. Este redirect é conveniência
 * de navegação; quem realmente protege são os guards das APIs, que repetem a
 * checagem no servidor a cada chamada.
 */
export default async function UsuariosPage() {
  const access = await getAdminAccess();
  if (!access) redirect("/login");
  if (!access.master && !access.owner) redirect("/dashboard");
  return <MonitoramentoPanel />;
}
