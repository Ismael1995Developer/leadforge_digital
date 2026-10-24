import { auth } from "@/auth";
import { JornadaView } from "@frontend/components/panel/jornada/JornadaView";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function JornadaPage() {
  const [space, session] = await Promise.all([getActiveSpace(), auth()]);
  const user = session?.user as
    | {
        id: string;
        name?: string | null;
        email?: string | null;
        role?: string | null;
      }
    | undefined;

  return (
    <JornadaView
      key={space.id}
      space={space}
      currentUserId={user?.id ?? ""}
      currentUserName={user?.name ?? "Você"}
      currentUserEmail={user?.email ?? ""}
      isAdmin={user?.role === "admin"}
    />
  );
}
