import { notFound } from "next/navigation";

import { auth } from "@/auth";
import { FlowConfiguracoes } from "@frontend/components/flow/FlowConfiguracoes";
import { loadFlowSecurity } from "@backend/lib/saas-quota/account";

export const dynamic = "force-dynamic";

/** O layout já provou o tenant; aqui só se lê a segurança de quem está logado. */
export default async function FlowConfiguracoesPage() {
  const session = await auth();
  if (!session?.user?.id) notFound();
  const security = await loadFlowSecurity(session.user.id);
  if (!security) notFound();
  return <FlowConfiguracoes security={security} />;
}
