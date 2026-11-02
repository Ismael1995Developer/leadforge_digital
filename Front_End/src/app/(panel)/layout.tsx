import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { PanelShell } from "@frontend/components/panel/PanelShell";
import { getActiveSpace, getAllowedSpaceIds } from "@backend/lib/spaces/server";
import { SPACE_OPTIONS } from "@backend/lib/spaces/config";
import { TaskTimerProvider } from "@backend/lib/tarefas/timer-context";
import { TabSpaceSync } from "@frontend/components/panel/TabSpaceSync";
import { ActiveTimersDock } from "@frontend/components/panel/tarefas/ActiveTimersDock";
import { WhatsAppProvider } from "@frontend/components/panel/whatsapp/WhatsAppProvider";
import { getSchedule } from "@backend/lib/usuarios/repository";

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

  // `schedule` depende do espaço ativo (Fase 8.4 — jornada por userId+space),
  // então só pode ser buscada depois que `space` resolver.
  const [space, allowedIds] = await Promise.all([
    getActiveSpace(),
    getAllowedSpaceIds(),
  ]);
  const schedule = await getSchedule(user.id, space.id);

  const spaceOptions = SPACE_OPTIONS.filter((o) => allowedIds.includes(o.id));

  return (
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
          userName={user.name ?? "Usuário"}
          userEmail={user.email ?? ""}
        >
          {children}
        </PanelShell>
        <ActiveTimersDock activeSpace={space.id} />
        <TabSpaceSync activeSpace={space.id} allowedSpaces={allowedIds} />
      </WhatsAppProvider>
    </TaskTimerProvider>
  );
}
