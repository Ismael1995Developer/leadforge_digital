import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import {
  FlowShell,
  type FlowNavItem,
} from "@frontend/components/flow/FlowShell";
import {
  isProductNotGranted,
  loadFlowAccount,
  loadOrganizationWithoutFlow,
} from "@backend/lib/saas-quota/account";
import { resolveActorTenancy } from "@backend/lib/tenant/actor-tenancy";
import { currentFlowSupport } from "@backend/lib/saas-master-access/session";
import { FlowSemProduto } from "@frontend/components/flow/FlowSemProduto";
import { FlowSupportBanner } from "@frontend/components/flow/FlowSupportBanner";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "LeadForge Flow",
  robots: { index: false, follow: false },
};

const NAV: (FlowNavItem & { module?: string })[] = [
  { href: "/flow", label: "Início" },
  { href: "/flow/crm", label: "CRM", module: "flow.crm" },
  { href: "/flow/contatos", label: "Contatos", module: "flow.crm" },
  { href: "/flow/tarefas", label: "Tarefas", module: "flow.projetos" },
  { href: "/flow/arquivos", label: "Arquivos", module: "flow.crm" },
  { href: "/flow/equipe", label: "Equipe", module: "flow.crm" },
  { href: "/flow/plano", label: "Plano" },
  { href: "/flow/novidades", label: "Novidades" },
  { href: "/flow/ajuda", label: "Ajuda" },
  { href: "/flow/ideias", label: "Ideias" },
  { href: "/flow/indicacoes", label: "Indicações" },
  { href: "/flow/suporte", label: "Suporte" },
  { href: "/flow/chat", label: "Conversar" },
  { href: "/flow/configuracoes", label: "Configurações" },
];

/**
 * Autoridade no servidor: o banco decide quem entra em `/flow`
 * (`resolveActorTenancy`). Tenant SaaS entra; a agência volta ao painel dela;
 * rascunho sem tenant volta ao cadastro; o resto vê aviso (sem redirecionar,
 * para não formar laço com o login). Organização sem o Flow concedido também vê
 * aviso (Bug-050): `/dashboard` manda o tenant de volta para cá.
 */
export default async function FlowLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const tenancy = await resolveActorTenancy({
    id: session.user.id,
    via: "session",
  });
  // Feature-030: Master com sessão de suporte válida lê a organização escolhida
  // (somente leitura; a escrita é recusada no middleware).
  const support =
    tenancy.kind === "agency"
      ? await currentFlowSupport(session.user.id)
      : null;
  if (tenancy.kind === "agency" && !support) redirect("/dashboard");
  if (tenancy.kind === "denied") {
    if (tenancy.reason === "signup_not_provisioned")
      redirect("/cadastro/painel");
    return (
      <main className="mx-auto max-w-md px-6 py-12">
        <h1 className="text-xl font-semibold">Acesso indisponível</h1>
        <p className="mt-2 text-muted-foreground">
          Esta conta não acessa o LeadForge Flow.
        </p>
        <Link
          href="/api/auth/signout"
          prefetch={false}
          className="mt-4 inline-block underline"
        >
          Sair
        </Link>
      </main>
    );
  }

  const tenantId = support
    ? support.tenantId
    : tenancy.kind === "tenant"
      ? tenancy.tenantId
      : null;
  if (!tenantId) redirect("/login");
  const account = await loadFlowAccount(tenantId, session.user.id).catch(
    (error) => {
      // Só "produto não concedido" vira aviso; o resto continua erro.
      if (isProductNotGranted(error)) return "sem-produto" as const;
      throw error;
    },
  );
  if (account === "sem-produto") {
    const org = await loadOrganizationWithoutFlow(tenantId, session.user.id);
    if (!org) redirect("/login");
    return (
      <>
        {support ? (
          <FlowSupportBanner organizationName={org.organizationName} />
        ) : null}
        <FlowSemProduto org={org} support={support !== null} />
      </>
    );
  }
  if (!account) redirect("/login");

  // Só módulo que o plano tem (ativo ou só leitura) entra na navegação.
  const ativos = new Set(
    account.modules
      .filter((m) => m.state === "active" || m.state === "read_only")
      .map((m) => m.key),
  );
  const nav = NAV.filter((i) => !i.module || ativos.has(i.module)).map(
    ({ href, label }) => ({ href, label }),
  );

  return (
    <>
      {support ? (
        <FlowSupportBanner organizationName={account.organizationName} />
      ) : null}
      <FlowShell organizationName={account.organizationName} nav={nav}>
        {children}
      </FlowShell>
    </>
  );
}
