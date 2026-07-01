import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { PanelShell } from "@/components/panel/PanelShell";
import { getActiveSpace, getAllowedSpaceIds } from "@/lib/spaces/server";
import { SPACE_OPTIONS } from "@/lib/spaces/config";
import { TaskTimerProvider } from "@/lib/tarefas/timer-context";
import { ActiveTimersDock } from "@/components/panel/tarefas/ActiveTimersDock";
import { WhatsAppProvider } from "@/components/panel/whatsapp/WhatsAppProvider";
import { WhatsAppOverlay } from "@/components/panel/whatsapp/WhatsAppOverlay";
import { getSchedule } from "@/lib/usuarios/repository";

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

  const [space, allowedIds, schedule] = await Promise.all([
    getActiveSpace(),
    getAllowedSpaceIds(),
    getSchedule(user.id),
  ]);

  const spaceOptions = SPACE_OPTIONS.filter((o) => allowedIds.includes(o.id));

  return (
    <TaskTimerProvider schedule={schedule}>
      <WhatsAppProvider isAdmin={isAdmin}>
        <PanelShell
          space={space}
          spaceOptions={spaceOptions}
          isAdmin={isAdmin}
          userName={user.name ?? "Usuário"}
          userEmail={user.email ?? ""}
        >
          {children}
        </PanelShell>
        <ActiveTimersDock />
        <WhatsAppOverlay />
      </WhatsAppProvider>
    </TaskTimerProvider>
  );
}
