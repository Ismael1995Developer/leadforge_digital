import { redirect } from "next/navigation";
import { requireAdmin } from "@backend/lib/auth-guard";
import { MarcaView } from "@frontend/components/panel/marca/MarcaView";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function MarcaPage() {
  await requireAdmin();
  const space = await getActiveSpace();
  if (!space.showTickets) redirect("/dashboard");
  return <MarcaView key={space.id} space={space} />;
}
