import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { auth } from "@/auth";
import { FlowConfiguracoes } from "@frontend/components/flow/FlowConfiguracoes";
import { loadAccessMethods } from "@backend/lib/auth/social/account";
import {
  SOCIAL_ACCOUNT_NOTICE_TEXT,
  socialAccountNotice,
} from "@backend/lib/auth/social/cookies";
import { loadFlowSecurity } from "@backend/lib/saas-quota/account";

export const dynamic = "force-dynamic";

/**
 * O layout já provou o tenant; aqui só se lê a segurança de quem está logado.
 * Feature-076.6: métodos de acesso (senha e provedores) e o aviso da volta do
 * provedor (`?social=…`, lista fechada).
 */
export default async function FlowConfiguracoesPage({
  searchParams,
}: {
  searchParams: Promise<{ social?: string | string[] }>;
}) {
  const session = await auth();
  if (!session?.user?.id) notFound();
  const security = await loadFlowSecurity(session.user.id);
  if (!security) notFound();
  const methods = await loadAccessMethods({
    userId: session.user.id,
    cookieHeader: (await headers()).get("cookie"),
  });
  const notice = socialAccountNotice((await searchParams).social);
  return (
    <FlowConfiguracoes
      security={security}
      methods={methods}
      notice={notice ? SOCIAL_ACCOUNT_NOTICE_TEXT[notice] : null}
    />
  );
}
