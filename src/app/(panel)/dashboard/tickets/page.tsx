import { redirect } from "next/navigation";
import { TicketsView } from "@/components/panel/tickets/TicketsView";
import { getActiveSpace } from "@/lib/spaces/server";
import { TICKET_FORMS } from "@/lib/tickets/form-config";

export const dynamic = "force-dynamic";

export default async function TicketsPage() {
  const space = await getActiveSpace();
  if (!space.showTickets) redirect("/dashboard");
  // Link público de abertura (se o formulário do espaço estiver habilitado).
  const form = TICKET_FORMS[space.id];
  const publicEnabled = Boolean(form?.enabled);

  return (
    <TicketsView
      key={space.id}
      space={space}
      publicPath={publicEnabled ? `/abrir-chamado/${space.id}` : null}
    />
  );
}
