import { ClienteDetail } from "@frontend/components/panel/clientes/ClienteDetail";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function ClienteDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const space = await getActiveSpace();
  return <ClienteDetail id={id} segments={space.segments} spaceId={space.id} />;
}
