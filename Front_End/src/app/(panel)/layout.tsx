import { auth } from "@/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { PanelShell } from "@frontend/components/panel/PanelShell";
import { getActiveSpace, getAllowedSpaceIds } from "@backend/lib/spaces/server";
import { SPACE_OPTIONS } from "@backend/lib/spaces/config";
import { TaskTimerProvider } from "@backend/lib/tarefas/timer-context";
import { TabSpaceSync } from "@frontend/components/panel/TabSpaceSync";
import { ActiveTimersDock } from "@frontend/components/panel/tarefas/ActiveTimersDock";
import { WhatsAppProvider } from "@frontend/components/panel/whatsapp/WhatsAppProvider";
import { getSchedule } from "@backend/lib/usuarios/repository";
import { resolveActorTenancy } from "@backend/lib/tenant/actor-tenancy";
import { panelAccessFor } from "@backend/lib/tenant/panel-access";
import { isMasterAdmin } from "@backend/lib/auth-guard";
import { PanelQueryProvider } from "@frontend/components/panel/shared/panel-queries";

export default async function PanelLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session) redirect("/login");

  const user = session.user as {
    id: string;
    name?: string | null;
    email?: string | null;
    role?: string | null;
  };
  const isAdmin = user.role === "admin";

  // Autoridade no servidor (Bug-021, I.2): o banco decide se a sessão é da
  // agência. O `saasSignup` do JWT e o middleware só adiantam o redirecionamento.
  const access = panelAccessFor(
    await resolveActorTenancy({ id: user.id, via: "session" }),
  );
  if (access.action === "redirect") redirect(access.to);
  if (access.action === "deny") {
    return (
      <main style={{ padding: "3rem 1.5rem", maxWidth: 480, margin: "0 auto" }}>
        <h1>Acesso indisponível</h1>
        <p>Esta conta não acessa o painel da agência.</p>
        <Link href="/api/auth/signout" prefetch={false}>
          Sair
        </Link>
      </main>
    );
  }

  // Só depois da checagem de acesso: `getAllowedSpaceIds` recusa conta que não
  // é da agência, e em paralelo com ela a conta SaaS veria erro em vez do
  // redirecionamento. `isMaster` não depende do espaço e vai junto (045.1).
  // Só decide se o item "Gestão SaaS" aparece; cada página dela exige
  // `requireMasterAdmin()` de novo (esconder link não é controle de acesso).
  const [space, allowedIds, isMaster] = await Promise.all([
    getActiveSpace(),
    getAllowedSpaceIds(),
    isAdmin ? isMasterAdmin(user.id) : Promise.resolve(false),
  ]);
  // `schedule` depende do espaço ativo (Fase 8.4 — jornada por userId+space),
  // então só pode ser buscada depois que `space` resolver.
  const schedule = await getSchedule(user.id, space.id);

  const spaceOptions = SPACE_OPTIONS.filter((o) => allowedIds.includes(o.id));

  // Cache de requisição do painel (Feature-045.3); o espaço entra na chave de
  // cada consulta (equipe e pipelines dependem dele).
  return (
    <PanelQueryProvider space={space.id}>
      <TaskTimerProvider
        schedule={schedule}
        currentUserId={user.id}
        activeSpace={space.id}
      >
        <WhatsAppProvider
          isAdmin={isAdmin}
          currentUserId={user.id}
          activeSpace={space.id}
        >
          <PanelShell
            space={space}
            spaceOptions={spaceOptions}
            isAdmin={isAdmin}
            isMasterAdmin={isMaster}
            userName={user.name ?? "Usuário"}
            userEmail={user.email ?? ""}
          >
            {children}
          </PanelShell>
          <ActiveTimersDock activeSpace={space.id} />
          <TabSpaceSync activeSpace={space.id} allowedSpaces={allowedIds} />
        </WhatsAppProvider>
      </TaskTimerProvider>
    </PanelQueryProvider>
  );
}
