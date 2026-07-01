import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth-guard";
import { MarcaView } from "@/components/panel/marca/MarcaView";
import { getActiveSpace } from "@/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function MarcaPage() {
  await requireAdmin();
  const space = await getActiveSpace();
  if (!space.showTickets) redirect("/dashboard");
  return <MarcaView key={space.id} space={space} />;
}
