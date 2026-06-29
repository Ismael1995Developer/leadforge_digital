import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { PanelShell } from "@/components/panel/PanelShell";
import { getActiveSpace } from "@/lib/spaces/server";
import { TaskTimerProvider } from "@/lib/tarefas/timer-context";
import { ActiveTimersDock } from "@/components/panel/tarefas/ActiveTimersDock";

export default async function PanelLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session) redirect("/login");

  const space = await getActiveSpace();

  return (
    <TaskTimerProvider>
      <PanelShell
        space={space}
        userName={session.user?.name ?? "Admin"}
        userEmail={session.user?.email ?? ""}
      >
        {children}
      </PanelShell>
      <ActiveTimersDock />
    </TaskTimerProvider>
  );
}
