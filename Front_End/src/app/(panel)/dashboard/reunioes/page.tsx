import { redirect } from "next/navigation";
import { ReunioesView } from "@frontend/components/panel/reunioes/ReunioesView";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

type SearchParams = { searchParams: Promise<{ start?: string }> };

export default async function ReunioesPage({ searchParams }: SearchParams) {
  const space = await getActiveSpace();
  if (!space.showMeetings) redirect("/dashboard");
  const { start } = await searchParams;
  return (
    <ReunioesView key={space.id} space={space} autoStart={start === "1"} />
  );
}
