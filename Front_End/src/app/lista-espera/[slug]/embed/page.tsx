import type { Metadata } from "next";
import { WaitlistPublic } from "@frontend/components/forms/WaitlistPublic";

// Versão incorporável (Feature-058.5): nunca indexada. Quem pode embutir é
// decidido pelo `frame-ancestors` que o middleware monta a partir das origens
// cadastradas na lista.
export const metadata: Metadata = {
  title: "Lista de espera",
  robots: { index: false, follow: false },
};

type Props = { params: Promise<{ slug: string }> };

export default async function WaitlistEmbedPage({ params }: Props) {
  const { slug } = await params;
  return (
    <main className="mx-auto w-full max-w-xl px-3 py-4">
      <WaitlistPublic slug={slug} mode="subscribe" />
    </main>
  );
}
