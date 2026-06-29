import { JornadaView } from "@/components/panel/jornada/JornadaView";
import { getActiveSpace } from "@/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function JornadaPage() {
  const space = await getActiveSpace();
  return <JornadaView key={space.id} space={space} />;
}
