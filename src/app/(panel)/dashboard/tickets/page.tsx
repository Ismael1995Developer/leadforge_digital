import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { TicketsView } from "@/components/panel/tickets/TicketsView";
import { getActiveSpace } from "@/lib/spaces/server";
import { ticketsCustomUrl } from "@/lib/spaces/config";
import { TICKET_FORMS } from "@/lib/tickets/form-config";

export const dynamic = "force-dynamic";

export default async function TicketsPage() {
  const [space, session] = await Promise.all([getActiveSpace(), auth()]);
  if (!space.showTickets) redirect("/dashboard");
  const user = session?.user as { role?: string | null } | undefined;
  // Link público de abertura (se o formulário do espaço estiver habilitado).
  const form = TICKET_FORMS[space.id];
  const publicEnabled = Boolean(form?.enabled);

  return (
    <TicketsView
      key={space.id}
      space={space}
      isAdmin={user?.role === "admin"}
      publicPath={
        publicEnabled
          ? // Caminho comercial quando o espaço tem um (ex.:
            // /ChamadosMyfamilybrasil). É o mesmo formulário — o middleware
            // reescreve — e é a URL que a equipe deve divulgar. A rota
            // /abrir-chamado/[espaço] continua valendo como fallback.
            (space.ticketsVanityPath ?? `/abrir-chamado/${space.id}`)
          : null
      }
      customPublicUrl={publicEnabled ? ticketsCustomUrl(space) : null}
    />
  );
}
