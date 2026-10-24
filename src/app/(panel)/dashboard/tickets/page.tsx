import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { TicketsView } from "@frontend/components/panel/tickets/TicketsView";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { ticketsPublicPath } from "@backend/lib/spaces/config";
import { TICKET_FORMS } from "@backend/lib/tickets/form-config";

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
      // Caminho comercial quando o espaço tem um (ex.:
      // /ChamadosMyfamilybrasil) — é o mesmo formulário, o middleware
      // reescreve, e é a URL que a equipe divulga. Sem ele, a rota canônica.
      publicPath={publicEnabled ? ticketsPublicPath(space) : null}
    />
  );
}
