import { ClientesList } from "@frontend/components/panel/clientes/ClientesList";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function ClientesPage() {
  const space = await getActiveSpace();
  return <ClientesList key={space.id} space={space} />;
}
