import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { resolveSaasAdminAccess } from "@frontend/server/master-admin";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import { SaasTabs } from "@frontend/components/panel/saas/SaasTabs";

export const dynamic = "force-dynamic";

/**
 * Gestão SaaS (Feature-019). Só existe no espaço da agência
 * (`showSaasAdmin`); o item do menu só esconde o link.
 */
export default async function SaasLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const acesso = await resolveSaasAdminAccess();
  if (acesso === "sem-master") redirect("/dashboard");
  if (acesso === "sem-espaco") notFound();

  if (acesso === "sem-2fa") {
    return (
      <PanelPage className="mx-auto max-w-2xl space-y-3 text-white">
        <h1 className="text-xl font-semibold">Gestão SaaS</h1>
        <p role="alert" className="text-sm text-navy-100/80">
          Esta área altera planos e acessos, por isso exige a verificação em
          duas etapas. Ative-a na sua conta e volte aqui.
        </p>
        <Link
          href="/dashboard/conta"
          className="inline-flex text-sm font-medium text-cyan-300 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
        >
          Ativar verificação em duas etapas
        </Link>
      </PanelPage>
    );
  }

  return (
    <PanelPage className="mx-auto max-w-6xl space-y-4 text-white">
      <header className="space-y-3">
        <h1 className="text-xl font-semibold">Gestão SaaS</h1>
        <SaasTabs />
      </header>
      {children}
    </PanelPage>
  );
}
